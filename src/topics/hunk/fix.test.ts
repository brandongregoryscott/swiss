import { first } from "lodash-es";
import { execFileSync } from "node:child_process";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "./notes.js";
import { Clipboard } from "../../shared/clipboard.js";
import { CommandError, Exec } from "../../shared/exec.js";
import { Fix } from "./fix.js";
import { Notes } from "./notes.js";
import { ReviewStore } from "./review-store.js";

const REPO = { host: "github.com", name: "app", owner: "acme" };
const PULL_REQUEST = {
    branch: "widget",
    clones: [],
    headSha: "abc",
    isFork: false,
    isYours: true,
    number: 7,
    repo: REPO,
    title: "Add widgets",
};
const WORKTREE = {
    branch: "widget",
    changedFiles: 0,
    directory: "/app",
    isNew: false,
};

let dataDir: string;
let store: ReviewStore;

beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "swiss-hunk-"));
    store = ReviewStore.forPullRequest(dataDir, REPO, 7);
    store.saveFiles([
        { patch: "@@ -4,2 +4,2 @@\n one\n-old\n+new ```\n", path: "app.ts" },
    ]);
});

afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dataDir, { force: true, recursive: true });
});

describe("Fix.candidates", () => {
    it("offers posted notes too, but not the fix agent's replies", () => {
        const notes = [
            note({ author: "style", key: "agent", source: "agent" }),
            note({ author: Notes.FIXER, key: "fixer", source: "agent" }),
            note({ key: "lost", status: "lost" }),
            note({ key: "posted", postedAt: "2026-01-02T03:04:05.000Z" }),
        ];

        expect(Fix.candidates(notes).map(({ key }) => key)).toEqual([
            "posted",
            "agent",
        ]);
    });
});

describe("Fix.candidates with replies", () => {
    it("leaves a reply out when the note it answers can be sent", () => {
        const notes = [
            note({ key: "root" }),
            note({ key: "reply", parentKey: "root" }),
            note({ key: "gone", source: "agent", status: "dismissed" }),
            note({ key: "orphan", parentKey: "gone" }),
        ];

        expect(Fix.candidates(notes).map(({ key }) => key)).toEqual([
            "root",
            "orphan",
        ]);
    });
});

describe("Fix.isSent", () => {
    it("counts a sent note as new once you reply to it again", () => {
        const root = note({ key: "root", sentAt: "2026-01-03T00:00:00.000Z" });
        const reply = note({
            createdAt: "2026-01-04T00:00:00.000Z",
            key: "reply",
            parentKey: "root",
        });
        const answer = {
            ...reply,
            author: Notes.FIXER,
            source: "agent" as const,
        };

        expect(Fix.isSent([root], root)).toBe(true);
        expect(Fix.isSent([root, answer], root)).toBe(true);
        expect(Fix.isSent([root, reply], root)).toBe(false);
    });
});

describe("Fix.prompt", () => {
    it("gives each note with its code, its thread and how to reply", () => {
        const parent = note({
            author: "style",
            key: "agent",
            sessionNoteId: "mcp:1",
            source: "agent",
            summary: "Rename this",
        });
        const reply = note({
            key: "reply",
            parentKey: "agent",
            summary: "To widget",
        });
        store.updateNotes(() => [parent, reply]);

        const prompt = promptFor([parent], "session-1");

        expect(prompt).toContain("## 1. app.ts:5\n\nReply ID: mcp:1");
        expect(prompt).toContain("````diff\n one\n-old\n+new ```\n````");
        expect(prompt).toContain("style: Rename this\n\nMe: To widget");
        expect(prompt).toContain(
            "hunk session comment add session-1 --reply-to"
        );
    });

    it("names the branch when there's no pull request", () => {
        const picked = note({});
        store.updateNotes(() => [picked]);
        const options = {
            notes: [picked],
            reviewed: { ...PULL_REQUEST, number: null, title: null },
            sessionId: null,
            store,
        };

        expect(Fix.prompt({ ...options, worktree: WORKTREE })).toContain(
            "on a branch of acme/app. widget is checked out here."
        );
        expect(Fix.prompt({ ...options, worktree: null })).toContain(
            "on a branch of acme/app. They're on widget."
        );
    });

    it("says when a line is one that was removed", () => {
        const removed = note({ side: "old" });
        store.updateNotes(() => [removed]);

        const prompt = promptFor([removed], null);

        expect(prompt).toContain("app.ts:5 (line number before the change)");
        expect(prompt).not.toContain("hunk session");
    });
});

describe("Fix.copy", () => {
    it("copies the prompt without assuming a checkout, and marks the notes sent", async () => {
        const copy = vi.spyOn(Clipboard, "copy").mockResolvedValue();
        const picked = note({ key: "one", sessionNoteId: "mcp:1" });
        store.updateNotes(() => [picked, note({ key: "two" })]);

        await copyNotes([picked]);

        const prompt = first(copy.mock.lastCall);
        expect(prompt).toContain("## 1. app.ts:5\n\nReply ID: mcp:1");
        expect(prompt).toContain("hunk session comment add session-1");
        expect(prompt).toContain("They're on its branch, widget.");
        expect(prompt).not.toContain("is checked out here.");
        expect(store.notes().map(({ sentAt }) => sentAt != null)).toEqual([
            true,
            false,
        ]);
    });

    it("forgets the selection once it's copied", async () => {
        vi.spyOn(Clipboard, "copy").mockResolvedValue();
        const picked = note({});
        store.updateNotes(() => [picked]);
        store.saveSelection({ key: true });

        await copyNotes([picked]);

        expect(store.selection()).toEqual({});
    });

    it("leaves notes unsent when they can't be copied", async () => {
        vi.spyOn(Clipboard, "copy").mockRejectedValue(
            new CommandError("no clipboard")
        );
        const picked = note({});
        store.updateNotes(() => [picked]);

        await expect(copyNotes([picked])).rejects.toThrow("no clipboard");

        expect(store.notes()).toEqual([picked]);
    });
});

describe("Fix.script", () => {
    it("starts Claude Code in the worktree with the prompt as it was written", () => {
        const bin = path.join(dataDir, "bin");
        const directory = path.join(dataDir, "it's $HOME");
        const promptFile = path.join(dataDir, "fix.md");
        mkdirSync(bin);
        mkdirSync(directory);
        writeFileSync(promptFile, 'Fix `rm` $(whoami) "it\'s"');
        const claude = path.join(bin, "claude");
        writeFileSync(claude, '#!/bin/bash\npwd\nprintf "%s\\n" "$@"\n');
        chmodSync(claude, 0o755);
        const script = path.join(dataDir, "fix.command");
        writeFileSync(
            script,
            Fix.script({
                directory,
                name: "Fix #7",
                path: `${bin}:/usr/bin:/bin`,
                promptFile,
            })
        );

        const output = execFileSync("/bin/bash", [script], {
            encoding: "utf8",
            env: { SHELL: "/usr/bin/true" },
        });

        expect(output.split("\n").slice(0, 4)).toEqual([
            expect.stringMatching(/it's \$HOME$/),
            'Fix `rm` $(whoami) "it\'s"',
            "--name",
            "Fix #7",
        ]);
    });
});

describe("Fix.start", () => {
    it("opens the script in your terminal and marks the notes sent", async () => {
        vi.stubEnv("TERM_PROGRAM", "iTerm.app");
        const run = vi.spyOn(Exec, "run").mockResolvedValue("");
        const picked = note({ key: "one" });
        store.updateNotes(() => [picked, note({ key: "two" })]);

        await start([picked]);
        vi.unstubAllEnvs();

        const script = path.join(store.directory, "fix.command");
        expect(run).toHaveBeenCalledWith("open", ["-a", "iTerm", script], {
            env: { GH_TOKEN: undefined, SWISS_HUNK_REVIEW: undefined },
        });
        expect(readFileSync(script, "utf8")).toContain("cd '/app'");
        expect(store.notes().map(({ sentAt }) => sentAt != null)).toEqual([
            true,
            false,
        ]);
    });

    it("leaves notes unsent when the terminal doesn't open", async () => {
        vi.spyOn(Exec, "run").mockRejectedValue(new CommandError("no app"));
        const picked = note({});
        store.updateNotes(() => [picked]);

        await expect(start([picked])).rejects.toThrow("no app");

        expect(store.notes()).toEqual([picked]);
    });
});

function note(fields: Partial<Note>): Note {
    return {
        author: "user",
        createdAt: "2026-01-02T03:04:05.000Z",
        details: null,
        key: "key",
        line: 5,
        parentKey: null,
        path: "app.ts",
        sessionNoteId: null,
        side: "new",
        source: "user",
        status: "placed",
        summary: "Why?",
        ...fields,
    };
}

function copyNotes(notes: Note[]): Promise<void> {
    return Fix.copy({
        notes,
        reviewed: PULL_REQUEST,
        sessionId: "session-1",
        store,
    });
}

function promptFor(notes: Note[], sessionId: null | string): string {
    return Fix.prompt({
        notes,
        reviewed: PULL_REQUEST,
        sessionId,
        store,
        worktree: WORKTREE,
    });
}

function start(notes: Note[]): Promise<void> {
    return Fix.start({
        clone: "/app",
        notes,
        reviewed: PULL_REQUEST,
        sessionId: null,
        store,
        worktree: WORKTREE,
    });
}
