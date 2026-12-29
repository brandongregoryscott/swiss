import { describe, expect, it } from "vitest";
import type { Note } from "./notes.js";
import { Selection } from "./selection.js";

const ONE = note("one");
const TWO = note("two");
const THREE = note("three");

describe("Selection", () => {
    it("carries what you ticked to a dialog with other defaults", () => {
        const saved = Selection.save(
            {},
            { after: [TWO], before: [ONE, TWO], candidates: [ONE, TWO] }
        );

        const result = Selection.ticked(saved, [ONE, TWO], () => false);

        expect(result).toEqual([TWO]);
    });

    it("uses the dialog's default for notes you haven't chosen on", () => {
        const saved = { one: false };

        const result = Selection.ticked(saved, [ONE, TWO], () => true);

        expect(result).toEqual([TWO]);
    });

    it("saves nothing when you leave the ticks as they were", () => {
        const saved = { three: true };

        const result = Selection.save(saved, {
            after: [ONE],
            before: [ONE],
            candidates: [ONE, TWO],
        });

        expect(result).toEqual(saved);
    });

    it("keeps choices on notes the dialog didn't offer", () => {
        const result = Selection.save(
            { three: true },
            { after: [], before: [ONE], candidates: [ONE] }
        );

        expect(result).toEqual({ one: false, three: true });
        expect(Selection.ticked(result, [ONE, THREE], () => false)).toEqual([
            THREE,
        ]);
    });
});

function note(key: string): Note {
    return {
        author: "style",
        createdAt: "2026-01-02T03:04:05.000Z",
        details: null,
        key,
        line: 1,
        parentKey: null,
        path: "app.ts",
        sessionNoteId: null,
        side: "new",
        source: "agent",
        status: "placed",
        summary: "Why?",
    };
}
