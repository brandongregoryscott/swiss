import { Config } from "@oclif/core";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScriptedPrompts } from "../../shared/scripted-prompts.js";
import { Terminal } from "../../shared/terminal.js";
import { ToolCaches } from "../../topics/clean/caches.js";
import Clean from "./index.js";

let root: string;

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "swiss-clean-command-"));
    mkdirSync(path.join(root, "dist"));
    vi.spyOn(ToolCaches, "find").mockResolvedValue([
        { command: ["fake"], name: "Fake", path: "/fake", size: 2_000_000 },
    ]);
});

afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { force: true, recursive: true });
});

describe("Clean progress", () => {
    it("shows what it's deleting and which cache it's emptying", async () => {
        vi.spyOn(ToolCaches, "clean").mockResolvedValue({
            freed: 2_000_000,
            name: "Fake",
            status: "cleaned",
        });
        const { clean, messages } = await command();

        await clean.run();

        expect(messages).toContainEqual(
            expect.stringMatching(/^Deleting 1 of 1/)
        );
        expect(messages).toContain("Emptying Fake cache, 2.0 MB");
        expect(existsSync(path.join(root, "dist"))).toBe(false);
    });

    it("clears the progress before reporting a failure", async () => {
        vi.spyOn(ToolCaches, "clean").mockResolvedValue({
            name: "Fake",
            reason: "in use",
            status: "error",
        });
        const { clean, messages } = await command();

        await clean.run();

        const failure = messages.findIndex((message) =>
            message.includes("in use")
        );
        expect(messages[failure - 1]).toBe("cleared");
    });
});

async function command() {
    const messages: string[] = [];
    const { prompts } = ScriptedPrompts.terminal([]);
    vi.spyOn(prompts, "spinner").mockReturnValue({
        clear: () => messages.push("cleared"),
        error: () => {},
        message: (message) => messages.push(message ?? ""),
        start: (message) => messages.push(message ?? ""),
        stop: () => {},
    });
    const clean = new Clean(
        [root, "--caches", "--yes"],
        await Config.load(path.join(import.meta.dirname, "../../.."))
    );
    clean.terminal = new Terminal({
        interactive: true,
        prompts,
        stdoutIsTerminal: false,
    });
    vi.spyOn(clean, "log").mockImplementation((message) => {
        messages.push(message ?? "");
    });
    return { clean, messages };
}
