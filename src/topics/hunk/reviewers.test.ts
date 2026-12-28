import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Reviewers } from "./reviewers.js";

let directory: string;

beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "swiss-reviewers-"));
});

afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(directory, { force: true, recursive: true });
});

describe("Reviewers.directory", () => {
    it("defaults to ~/reviewer-agents", () => {
        vi.stubEnv("SWISS_REVIEWER_AGENTS_DIR", undefined);

        const result = Reviewers.directory();

        expect(result).toBe(path.join(homedir(), "reviewer-agents"));
    });

    it("uses SWISS_REVIEWER_AGENTS_DIR when it's set", () => {
        vi.stubEnv("SWISS_REVIEWER_AGENTS_DIR", "/custom");

        const result = Reviewers.directory();

        expect(result).toBe("/custom");
    });
});

describe("Reviewers.list", () => {
    it("lists the Markdown files other than the README by name", async () => {
        write("style.md", "---\ndescription: Style\n---\nCheck style.\n");
        write("security.md", "---\ndescription: Security\n---\nCheck it.\n");
        write("README.md", "# Reviewers\n");
        write("notes.txt", "Not a reviewer\n");

        const result = await Reviewers.list(directory);

        expect(result.map(({ name }) => name)).toEqual(["security", "style"]);
    });

    it("is empty when the directory doesn't exist", async () => {
        const result = await Reviewers.list(path.join(directory, "missing"));

        expect(result).toEqual([]);
    });
});

describe("Reviewers.parse", () => {
    it("reads the frontmatter and prompt", () => {
        const file = path.join(directory, "style.md");

        const result = Reviewers.parse(
            file,
            [
                "---",
                "description: Style",
                'commentPrefix: "[StyleBot]"',
                "model: opus",
                "effort: high",
                "instructions: ./style/SKILL.md",
                "tools: Read, Agent",
                "editsPullRequest: true",
                "---",
                "",
                "Check style.",
                "",
            ].join("\n")
        );

        expect(result).toEqual({
            commentPrefix: "[StyleBot]",
            description: "Style",
            editsPullRequest: true,
            effort: "high",
            instructionsPath: path.join(directory, "style/SKILL.md"),
            model: "opus",
            name: "style",
            path: file,
            prompt: "Check style.",
            tools: ["Read", "Agent"],
        });
    });

    it("rejects files it can't use", () => {
        const testCases = [
            { error: "needs frontmatter", text: "Check style." },
            { error: "needs frontmatter", text: "---\nmodel: opus\n---\nHi" },
            {
                error: "doesn't know: modle",
                text: "---\ndescription: Style\nmodle: opus\n---\nHi",
            },
            {
                error: "no prompt or instructions",
                text: "---\ndescription: Style\n---\n",
            },
        ];

        for (const { error, text } of testCases) {
            expect(() => Reviewers.parse("/style.md", text), text).toThrow(
                error
            );
        }
    });
});

describe("Reviewers.named", () => {
    it("names the reviewers there are when one is unknown", async () => {
        write("style.md", "---\ndescription: Style\n---\nCheck style.\n");
        const reviewers = await Reviewers.list(directory);

        const find = () => Reviewers.named(reviewers, ["style", "typo"]);

        expect(find).toThrow("No reviewer called typo. There's style");
    });
});

describe("Reviewers.instructions", () => {
    it("combines the instructions file with the prompt", async () => {
        mkdirSync(path.join(directory, "skill"));
        write("skill/SKILL.md", "---\nname: style\n---\nUse the guide.\n");
        write(
            "style.md",
            "---\ndescription: Style\ninstructions: skill/SKILL.md\n---\nBe kind.\n"
        );
        const [reviewer] = await Reviewers.list(directory);

        const result = await Reviewers.instructions(reviewer!);

        expect(result).toBe(
            `Use the guide.\n\nRelative paths in the instructions above start in ${path.join(directory, "skill")}.\n\nBe kind.`
        );
    });

    it("says when the instructions file is missing", async () => {
        write(
            "style.md",
            "---\ndescription: Style\ninstructions: skill/SKILL.md\n---\n"
        );
        const [reviewer] = await Reviewers.list(directory);

        const result = Reviewers.instructions(reviewer!);

        await expect(result).rejects.toThrow("which doesn't exist");
    });
});

function write(name: string, text: string): void {
    writeFileSync(path.join(directory, name), text);
}
