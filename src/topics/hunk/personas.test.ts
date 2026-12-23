import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserError } from "../../shared/errors.js";
import { Exec } from "../../shared/exec.js";
import { Personas } from "./personas.js";

afterEach(() => vi.restoreAllMocks());

describe("Personas.directory", () => {
    it("uses SWISS_REVIEWER_AGENTS_DIR when it's set", () => {
        const result = Personas.directory({
            SWISS_REVIEWER_AGENTS_DIR: "/custom",
        });

        expect(result).toBe("/custom");
    });

    it("defaults to ~/reviewer-agents", () => {
        const result = Personas.directory({});

        expect(result).toBe(path.join(homedir(), "reviewer-agents"));
    });
});

describe("Personas.list and Personas.resolve", () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), "swiss-personas-"));
        writeFileSync(
            path.join(dir, "vadim.md"),
            "- Flags N+1 queries\n",
            "utf8"
        );
        writeFileSync(
            path.join(dir, "ramon.md"),
            "- Flags missing tests\n",
            "utf8"
        );
        writeFileSync(path.join(dir, "notes.txt"), "not a persona\n", "utf8");
    });
    afterEach(() => rmSync(dir, { force: true, recursive: true }));

    it("lists every markdown file, alphabetically, ignoring non-markdown files", async () => {
        const result = await Personas.list(dir);

        expect(result).toEqual([
            { name: "ramon", path: path.join(dir, "ramon.md") },
            { name: "vadim", path: path.join(dir, "vadim.md") },
        ]);
    });

    it("defaults to an empty list for a directory that doesn't exist", async () => {
        const result = await Personas.list(path.join(dir, "missing"));

        expect(result).toEqual([]);
    });

    it("resolves a registered persona by name", async () => {
        const result = await Personas.resolve("vadim", dir);

        expect(result).toEqual({
            name: "vadim",
            path: path.join(dir, "vadim.md"),
        });
    });

    it("throws listing what's registered when the name is missing", async () => {
        await expect(Personas.resolve("ghost", dir)).rejects.toThrow(UserError);
        await expect(Personas.resolve("ghost", dir)).rejects.toThrow(
            /ramon, vadim/
        );
    });

    it("throws saying none are registered when the directory is empty", async () => {
        const emptyDir = mkdtempSync(
            path.join(tmpdir(), "swiss-personas-empty-")
        );

        await expect(Personas.resolve("ghost", emptyDir)).rejects.toThrow(
            /none registered/
        );

        rmSync(emptyDir, { force: true, recursive: true });
    });
});

describe("Personas.review", () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), "swiss-personas-review-"));
        writeFileSync(
            path.join(dir, "vadim.md"),
            "- Flags N+1 queries\n",
            "utf8"
        );
    });
    afterEach(() => rmSync(dir, { force: true, recursive: true }));

    it("parses the last fenced json block out of claude's result", async () => {
        const claudeOutput = JSON.stringify({
            is_error: false,
            result: 'Here is my review:\n```json\n{"summary": "Looks fine", "focusPoints": [{"file": "a.ts", "reason": "N+1 query"}]}\n```',
        });
        vi.spyOn(Exec, "run").mockResolvedValue(claudeOutput);

        const result = await Personas.review({
            diff: "diff --git a/a.ts b/a.ts",
            dir,
            name: "vadim",
        });

        expect(result).toEqual({
            findings: { summary: "Looks fine" },
            focusPoints: [{ file: "a.ts", reason: "N+1 query" }],
        });
    });

    it("takes the last json block when the result shows more than one", async () => {
        const claudeOutput = JSON.stringify({
            is_error: false,
            result: 'Draft:\n```json\n{"summary": "Draft, ignore"}\n```\nFinal:\n```json\n{"summary": "Final answer"}\n```',
        });
        vi.spyOn(Exec, "run").mockResolvedValue(claudeOutput);

        const result = await Personas.review({
            diff: "diff",
            dir,
            name: "vadim",
        });

        expect(result.findings.summary).toBe("Final answer");
    });

    it("throws when claude reports an error", async () => {
        const claudeOutput = JSON.stringify({
            error: "overloaded",
            is_error: true,
        });
        vi.spyOn(Exec, "run").mockResolvedValue(claudeOutput);

        await expect(
            Personas.review({ diff: "diff", dir, name: "vadim" })
        ).rejects.toThrow(/overloaded/);
    });

    it("throws when the result has no fenced json block", async () => {
        const claudeOutput = JSON.stringify({
            is_error: false,
            result: "No JSON here.",
        });
        vi.spyOn(Exec, "run").mockResolvedValue(claudeOutput);

        await expect(
            Personas.review({ diff: "diff", dir, name: "vadim" })
        ).rejects.toThrow(UserError);
    });

    it("throws when the fenced block isn't valid json", async () => {
        const claudeOutput = JSON.stringify({
            is_error: false,
            result: "```json\n{not valid json\n```",
        });
        vi.spyOn(Exec, "run").mockResolvedValue(claudeOutput);

        await expect(
            Personas.review({ diff: "diff", dir, name: "vadim" })
        ).rejects.toThrow(/invalid JSON/);
    });

    it("pipes the persona guidance and diff to claude over stdin", async () => {
        const claudeOutput = JSON.stringify({
            is_error: false,
            result: '```json\n{"summary": "ok"}\n```',
        });
        const run = vi.spyOn(Exec, "run").mockResolvedValue(claudeOutput);

        await Personas.review({
            diff: "diff --git a/a.ts b/a.ts",
            dir,
            name: "vadim",
        });

        expect(run).toHaveBeenCalledWith(
            "claude",
            ["--print", "--output-format", "json", "--restricted"],
            { input: expect.stringContaining("Flags N+1 queries") }
        );
        expect(run).toHaveBeenCalledWith(
            "claude",
            ["--print", "--output-format", "json", "--restricted"],
            { input: expect.stringContaining("diff --git a/a.ts b/a.ts") }
        );
    });
});
