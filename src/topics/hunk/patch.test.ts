import { describe, expect, it } from "vitest";
import { Patch } from "./patch.js";

const PATCH = [
    "diff --git a/app.ts b/app.ts",
    "--- a/app.ts",
    "+++ b/app.ts",
    "@@ -1,3 +1,4 @@",
    " one",
    "-two",
    "+second",
    "+third",
    " four",
    "@@ -20 +21 @@ function run() {",
    "--- old flag",
    "+++ new flag",
    "\\ No newline at end of file",
    "",
].join("\n");

describe("Patch.lines", () => {
    it("numbers the lines of every hunk, even ones that look like file headers", () => {
        const result = Patch.lines(PATCH);

        expect(result).toEqual([
            { hunk: 0, kind: "context", new: 1, old: 1, text: "one" },
            { hunk: 0, kind: "removed", new: null, old: 2, text: "two" },
            { hunk: 0, kind: "added", new: 2, old: null, text: "second" },
            { hunk: 0, kind: "added", new: 3, old: null, text: "third" },
            { hunk: 0, kind: "context", new: 4, old: 3, text: "four" },
            {
                hunk: 1,
                kind: "removed",
                new: null,
                old: 20,
                text: "-- old flag",
            },
            { hunk: 1, kind: "added", new: 21, old: null, text: "++ new flag" },
        ]);
    });
});

describe("Patch.has", () => {
    it("finds a line only on the side that has it", () => {
        const isNew = Patch.has(PATCH, { line: 21, side: "new" });
        const isOld = Patch.has(PATCH, { line: 21, side: "old" });

        expect(isNew).toBe(true);
        expect(isOld).toBe(false);
    });
});

describe("Patch.firstChange", () => {
    it("returns the first line that changed", () => {
        const result = Patch.firstChange(PATCH);

        expect(result).toEqual({ line: 2, side: "old" });
    });

    it("returns null when no lines changed", () => {
        const result = Patch.firstChange("rename from a.ts\nrename to b.ts\n");

        expect(result).toBeNull();
    });
});

describe("Patch.render", () => {
    it("shows both line numbers and separates hunks", () => {
        const result = Patch.render([{ patch: PATCH, path: "app.ts" }], 10_000);

        expect(result).toBe(
            [
                "### app.ts",
                "",
                "    1     1   one",
                "    2       - two",
                "          2 + second",
                "          3 + third",
                "    3     4   four",
                "...",
                "   20       - -- old flag",
                "         21 + ++ new flag",
            ].join("\n")
        );
    });

    it("leaves out the largest files when the diff is over budget", () => {
        const small = "@@ -0,0 +1 @@\n+small";

        const result = Patch.render(
            [
                { patch: PATCH, path: "large.ts" },
                { patch: small, path: "small.ts" },
            ],
            50
        );

        expect(result).toContain("### large.ts\n\nLeft out because");
        expect(result).toContain("+ small");
    });
});
