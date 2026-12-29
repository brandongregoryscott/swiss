import { existsSync, mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Note } from "./notes.js";
import { ReviewStore } from "./review-store.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const REPO = { host: "github.com", name: "App", owner: "Acme" };

let dataDir: string;
let store: ReviewStore;

beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "swiss-hunk-"));
    store = ReviewStore.forPullRequest(dataDir, REPO, 7);
});

afterEach(() => {
    rmSync(dataDir, { force: true, recursive: true });
});

describe("ReviewStore", () => {
    it("reads back what it saved", () => {
        const notes = [note("agent")];
        const files = [{ patch: "@@", path: "app.ts" }];

        store.updateNotes(() => notes);
        store.saveFiles(files);
        store.savePid(42);

        const reopened = ReviewStore.forPullRequest(dataDir, REPO, 7);
        expect(reopened.notes()).toEqual(notes);
        expect(reopened.files()).toEqual(files);
        expect(reopened.pid()).toBe(42);
    });

    it("keeps the selection until it's cleared", () => {
        store.saveSelection({ one: true });
        const reopened = ReviewStore.forPullRequest(dataDir, REPO, 7);
        const saved = reopened.selection();

        reopened.clearSelection();

        expect(saved).toEqual({ one: true });
        expect(store.selection()).toEqual({});
    });

    it("is empty before anything is saved", () => {
        expect(store.notes()).toEqual([]);
        expect(store.reports()).toEqual([]);
        expect(store.pid()).toBeNull();
    });

    it("changes only the given fields of a reviewer's report", () => {
        store.updateReport("style", { status: "done", summary: "Fine" });

        store.updateReport("style", { status: "running" });

        expect(store.reports()).toMatchObject([
            { reviewer: "style", status: "running", summary: "Fine" },
        ]);
    });

    it("marks reports left running as stopped", () => {
        store.updateReport("security", { status: "done" });
        store.updateReport("style", { status: "running" });

        store.stopReports();

        expect(store.reports()).toMatchObject([
            { reviewer: "security", status: "done" },
            { reviewer: "style", status: "stopped" },
        ]);
    });
});

describe("ReviewStore.forBranch", () => {
    it("keeps similar names and different bases apart", () => {
        const root = mkdtempSync(path.join(tmpdir(), "swiss-hunk-"));
        const repo = { host: "github.com", name: "app", owner: "acme" };
        const directories = [
            ReviewStore.forBranch(root, repo, "fix/a"),
            ReviewStore.forBranch(root, repo, "fix-a"),
            ReviewStore.forBranch(root, repo, "fix/a", "below"),
            ReviewStore.forPullRequest(root, repo, 7),
        ].map(({ directory }) => directory);
        rmSync(root, { force: true, recursive: true });

        expect(new Set(directories).size).toBe(4);
    });
});

describe("ReviewStore.prune", () => {
    it("deletes a review unused for 30 days", () => {
        store.updateNotes(() => [note("agent")]);
        age(31);

        ReviewStore.prune(dataDir);

        expect(existsSync(store.directory)).toBe(false);
    });

    it("keeps a review used more recently", () => {
        age(29);

        ReviewStore.prune(dataDir);

        expect(existsSync(store.directory)).toBe(true);
    });

    it("keeps an old review with the user's own notes", () => {
        store.updateNotes(() => [note("user")]);
        age(31);

        ReviewStore.prune(dataDir);

        expect(existsSync(store.directory)).toBe(true);
    });
});

function age(days: number): void {
    const time = new Date(Date.now() - days * DAY_MS);
    utimesSync(store.directory, time, time);
}

function note(source: Note["source"]): Note {
    return {
        author: "style",
        createdAt: "2026-01-02T03:04:05.000Z",
        details: null,
        key: "key",
        line: 2,
        parentKey: null,
        path: "app.ts",
        sessionNoteId: null,
        side: "new",
        source,
        status: "placed",
        summary: "Why?",
    };
}
