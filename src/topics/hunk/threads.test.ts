import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "./notes.js";
import { CommandError } from "../../shared/exec.js";
import { Notes } from "./notes.js";
import { ReviewStore } from "./review-store.js";
import { HunkSession } from "./session.js";
import { Threads } from "./threads.js";

const PATCH =
    "@@ -1,2 +1,2 @@\n one\n-old\n+new\n@@ -20 +20 @@\n-before\n+after";
const PLACE = { hunk: 0, patch: PATCH, path: "app.ts", position: null };
const REPO = { host: "github.com", name: "app", owner: "acme" };

let dataDir: string;
let session: HunkSession;
let store: ReviewStore;

beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "swiss-hunk-"));
    store = ReviewStore.forPullRequest(dataDir, REPO, 7);
    session = new HunkSession("one");
});

afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dataDir, { force: true, recursive: true });
});

describe("Threads.at", () => {
    it("prefers threads on the cursor's line to others in the hunk", () => {
        const notes = [
            note({ key: "context", line: 1, sessionNoteId: "1" }),
            note({ key: "added", line: 2, sessionNoteId: "2" }),
            note({ key: "reply", parentKey: "added", sessionNoteId: "3" }),
            note({ key: "elsewhere", line: 20, sessionNoteId: "4" }),
        ];
        const keysAt = (
            position: { line: number; side: "new" | "old" } | null
        ) => Threads.at(notes, { ...PLACE, position }).map(({ key }) => key);

        expect(keysAt({ line: 2, side: "new" })).toEqual(["added"]);
        expect(keysAt({ line: 2, side: "old" })).toEqual(["context", "added"]);
        expect(keysAt(null)).toEqual(["context", "added"]);
    });
});

describe("Threads.resolve", () => {
    it("swaps a thread for one short note, and reopening puts it all back", async () => {
        const hunk = fakeHunk();
        const thread = [
            note({ key: "root", sessionNoteId: "a", source: "user" }),
            note({
                author: "fix agent",
                details: "In app.ts",
                key: "reply",
                parentKey: "root",
                sessionNoteId: "b",
                summary: "Fixed",
            }),
            note({ key: "other", line: 20, sessionNoteId: "c" }),
        ];
        store.updateNotes(() => thread);

        await Threads.resolve(store, session, "root", "wontFix");

        expect(hunk.remove.mock.calls).toEqual([["b"], ["a"]]);
        expect(hunk.shown()).toEqual([
            ["✓ Won't fix", "Why? (1 reply) · C to reopen"],
        ]);
        expect(store.notes()).toMatchObject([
            { resolved: { outcome: "wontFix" }, sessionNoteId: "new-1" },
            { sessionNoteId: null, summary: "Fixed" },
            { sessionNoteId: "c" },
        ]);
        expect(Notes.open(store.notes())).toHaveLength(1);

        await Threads.reopen(store, session, "root");

        expect(hunk.shown()).toEqual([
            ["you", "Why?"],
            ["fix agent", "Fixed"],
        ]);
        expect(
            store.notes().map((saved) => ({ ...saved, sessionNoteId: null }))
        ).toEqual(thread.map((saved) => ({ ...saved, sessionNoteId: null })));
    });

    it("keeps the thread, resolved, when Hunk can't show the change", async () => {
        vi.spyOn(session, "add").mockRejectedValue(new CommandError("gone"));
        store.updateNotes(() => [note({ key: "root", sessionNoteId: "a" })]);

        await expect(
            Threads.resolve(store, session, "root", "done")
        ).rejects.toThrow("gone");

        expect(store.notes()).toMatchObject([
            {
                resolved: { outcome: "done" },
                sessionNoteId: null,
                summary: "Why?",
            },
        ]);
    });
});

// Reports notes added and removed the way Hunk does, as the extension passes them on.
function fakeHunk() {
    const shown = new Map<string, string[]>();
    let count = 0;
    vi.spyOn(session, "add").mockImplementation((comments) =>
        Promise.resolve(
            comments.map((comment) => {
                const id = `new-${++count}`;
                const { author, details, location, summary } = comment;
                shown.set(id, [author, summary]);
                const parent =
                    "replyTo" in location
                        ? store
                              .notes()
                              .find(
                                  ({ sessionNoteId }) =>
                                      sessionNoteId === location.replyTo
                              )!
                        : null;
                store.updateNotes((notes) =>
                    Notes.apply(notes, {
                        kind: "created",
                        note: {
                            anchor: {
                                preferred:
                                    parent ??
                                    (location as { line: number; side: "new" }),
                            },
                            author,
                            id,
                            rationale: details ?? undefined,
                            source: "agent",
                            summary,
                        },
                        path: comment.path,
                    })
                );
                return id;
            })
        )
    );
    const remove = vi.spyOn(session, "remove").mockImplementation((id) => {
        shown.delete(id);
        store.updateNotes((notes) =>
            Notes.apply(notes, {
                kind: "removed",
                note: { anchor: {}, id, source: "agent", summary: "" },
                path: null,
            })
        );
        return Promise.resolve();
    });
    return { remove, shown: () => [...shown.values()] };
}

function note(fields: Partial<Note>): Note {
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
        source: "agent",
        status: "placed",
        summary: "Why?",
        ...fields,
    };
}
