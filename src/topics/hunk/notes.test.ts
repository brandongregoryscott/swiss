import { describe, expect, it } from "vitest";
import type { ChangedNote, Note } from "./notes.js";
import { Notes } from "./notes.js";

const BEFORE = patchOf(["alpha", "const total = sum(items);", "omega"]);

describe("Notes.apply", () => {
    it("adds a note the user typed", () => {
        const result = Notes.apply([], {
            kind: "created",
            note: changedNote(),
            path: "app.ts",
        });

        expect(result).toEqual([
            {
                author: "user",
                createdAt: "2026-01-02T03:04:05.000Z",
                details: null,
                key: expect.any(String) as string,
                line: 2,
                parentKey: null,
                path: "app.ts",
                sessionNoteId: "user:1",
                side: "new",
                source: "user",
                status: "placed",
                summary: "Why?",
            },
        ]);
    });

    it("links a reply to its parent and takes its path", () => {
        const parent = note({ sessionNoteId: "mcp:1" });

        const result = Notes.apply([parent], {
            kind: "created",
            note: changedNote({ parentId: "mcp:1" }),
            path: null,
        });

        expect(result[1]).toMatchObject({
            parentKey: parent.key,
            path: parent.path,
        });
    });

    it("matches a note that was put back to the saved one", () => {
        const saved = note({ source: "user" });

        const result = Notes.apply([saved], {
            kind: "created",
            note: changedNote({ id: "mcp:9", source: "agent" }),
            path: null,
        });

        expect(result).toEqual([{ ...saved, sessionNoteId: "mcp:9" }]);
    });

    it("saves an edit", () => {
        const saved = note({ sessionNoteId: "user:1" });

        const result = Notes.apply([saved], {
            kind: "updated",
            note: changedNote({ summary: "Why not?" }),
            path: null,
        });

        expect(result).toEqual([{ ...saved, summary: "Why not?" }]);
    });

    it("deletes a note of the user's that they remove", () => {
        const saved = note({ sessionNoteId: "user:1", source: "user" });

        const result = Notes.apply([saved], {
            kind: "removed",
            note: changedNote(),
            path: null,
        });

        expect(result).toEqual([]);
    });

    it("remembers that a reviewer's note was dismissed", () => {
        const saved = note({ sessionNoteId: "user:1" });

        const result = Notes.apply([saved], {
            kind: "removed",
            note: changedNote(),
            path: null,
        });

        expect(result).toEqual([{ ...saved, status: "dismissed" }]);
    });
});

describe("Notes.apply to a resolved thread", () => {
    it("keeps the thread when the note standing in for it is deleted or changed", () => {
        const root = note({
            resolved: { at: "2026-01-02T03:04:05.000Z", outcome: "done" },
            sessionNoteId: "mcp:1",
            source: "user",
        });
        const change = {
            note: changedNote({ id: "mcp:1", summary: "x" }),
            path: null,
        };

        expect(Notes.apply([root], { ...change, kind: "updated" })).toEqual([
            root,
        ]);
        expect(Notes.apply([root], { ...change, kind: "removed" })).toEqual([
            { ...root, sessionNoteId: null },
        ]);
    });
});

describe("Notes.hold", () => {
    const held = Notes.hold([
        {
            author: "style",
            details: null,
            location: { line: 2, side: "new" },
            path: "app.ts",
            summary: "Hm",
        },
    ]);

    it("waits for the note's file to be showing", () => {
        expect(Notes.held(held, new Set(["other.ts"]))).toEqual([]);
        expect(Notes.held(held, new Set(["app.ts"]))).toEqual(held);
    });

    it("stops waiting once the note is in Hunk, or the review is opened again", () => {
        const showing = new Set(["app.ts"]);
        const keys = new Set(held.map(({ key }) => key));

        expect(Notes.held(Notes.release(held, keys), showing)).toEqual([]);
        expect(Notes.held(Notes.detach(held), showing)).toEqual([]);
        expect(Notes.shown(Notes.detach(held))).toHaveLength(1);
    });
});

describe("Notes.carry", () => {
    it("moves a note with its line", () => {
        const after = patchOf([
            "first",
            "alpha",
            "const total = sum(items);",
            "omega",
        ]);

        const result = Notes.carry([note()], BEFORE, after);

        expect(result).toEqual([note({ line: 3 })]);
    });

    it("picks the copy of a repeated line with the same code around it", () => {
        const after = patchOf([
            "beta",
            "const total = sum(items);",
            "gamma",
            "alpha",
            "const total = sum(items);",
            "omega",
        ]);

        const result = Notes.carry([note()], BEFORE, after);

        expect(result).toEqual([note({ line: 5 })]);
    });

    it("drops a reviewer's note whose line is gone", () => {
        const after = patchOf(["alpha", "omega"]);

        const result = Notes.carry([note()], BEFORE, after);

        expect(result).toEqual([]);
    });

    it("keeps the user's note as lost when its line is gone", () => {
        const after = patchOf(["alpha", "omega"]);

        const result = Notes.carry([note({ source: "user" })], BEFORE, after);

        expect(result).toEqual([note({ source: "user", status: "lost" })]);
    });

    it("keeps the user's note as lost when its file left the diff", () => {
        const result = Notes.carry([note({ source: "user" })], BEFORE, []);

        expect(result).toEqual([note({ source: "user", status: "lost" })]);
    });

    it("says what a lost reply was replying to", () => {
        const parent = note({ key: "parent", summary: "Rename this" });
        const reply = note({
            key: "reply",
            parentKey: "parent",
            source: "user",
        });

        const result = Notes.carry([parent, reply], BEFORE, []);

        expect(result).toEqual([
            {
                ...reply,
                details: "In reply to: Rename this",
                status: "lost",
            },
        ]);
    });

    it("keeps a resolved thread whose code is gone", () => {
        const root = note({
            key: "root",
            resolved: { at: "2026-01-02T03:04:05.000Z", outcome: "done" },
        });
        const reply = note({ key: "reply", parentKey: "root" });

        const result = Notes.carry([root, reply], BEFORE, []);

        expect(result).toEqual([
            { ...root, status: "lost" },
            { ...reply, status: "lost" },
        ]);
    });

    it("leaves dismissed notes alone", () => {
        const dismissed = note({ status: "dismissed" });

        const result = Notes.carry([dismissed], BEFORE, []);

        expect(result).toEqual([dismissed]);
    });
});

function patchOf(lines: string[]) {
    const patch = [
        `@@ -0,0 +1,${lines.length} @@`,
        ...lines.map((line) => `+${line}`),
    ].join("\n");
    return [{ patch, path: "app.ts" }];
}

function note(fields: Partial<Note> = {}): Note {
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

function changedNote(fields: Partial<ChangedNote> = {}): ChangedNote {
    return {
        anchor: { preferred: { line: 2, side: "new" } },
        author: "user",
        createdAt: "2026-01-02T03:04:05.000Z",
        id: "user:1",
        source: "user",
        summary: "Why?",
        ...fields,
    };
}
