import { describe, expect, it } from "vitest";
import { ReviewComments } from "./review-comments.js";

const FILES = [
    { patch: "@@ -4 +4 @@\n-old\n+new", path: "app.ts" },
    { patch: "rename from a.ts\nrename to b.ts", path: "b.ts" },
];

describe("ReviewComments.place", () => {
    it("puts a comment on its line", () => {
        const { placed, unplaced } = ReviewComments.place(
            "style",
            [{ details: "Because", file: "./app.ts", line: 4, summary: "Hm" }],
            FILES
        );

        expect(placed).toEqual([
            {
                author: "style",
                details: "Because",
                location: { line: 4, side: "new" },
                path: "app.ts",
                summary: "Hm",
            },
        ]);
        expect(unplaced).toEqual([]);
    });

    it("moves a comment on a line outside the diff to the first change and says so", () => {
        const { placed } = ReviewComments.place(
            "style",
            [{ details: "Because", file: "app.ts", line: 90, summary: "Hm" }],
            FILES
        );

        expect(placed).toMatchObject([
            {
                details: "About line 90: Because",
                location: { line: 4, side: "old" },
            },
        ]);
    });

    it("puts a comment without a line on the first change", () => {
        const { placed } = ReviewComments.place(
            "style",
            [{ file: "app.ts", summary: "Hm" }],
            FILES
        );

        expect(placed).toMatchObject([
            { details: null, location: { line: 4, side: "old" } },
        ]);
    });

    it("reports comments on files with no lines in the diff", () => {
        const { placed, unplaced } = ReviewComments.place(
            "style",
            [
                { file: "b.ts", summary: "Renamed" },
                { file: "other.ts", line: 2, summary: "Elsewhere" },
            ],
            FILES
        );

        expect(placed).toEqual([]);
        expect(unplaced).toEqual([
            { details: null, path: "b.ts", summary: "Renamed" },
            {
                details: "About line 2:",
                path: "other.ts",
                summary: "Elsewhere",
            },
        ]);
    });
});
