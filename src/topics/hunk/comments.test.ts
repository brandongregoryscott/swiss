import { describe, expect, it } from "vitest";
import { Comments } from "./comments.js";

describe("Comments.build", () => {
    it("turns the summary into a comment on the first known file", () => {
        const findings = { summary: "Looks reasonable overall." };

        const result = Comments.build({
            author: "vadim",
            findings,
            focusPoints: [],
            knownFiles: new Set(["src/a.ts", "src/b.ts"]),
        });

        expect(result.comments).toEqual([
            {
                author: "vadim",
                filePath: "src/a.ts",
                hunk: 1,
                rationale: "Looks reasonable overall.",
                summary: "Review summary",
            },
        ]);
    });

    it("turns each cluster file into a comment when it's in the diff", () => {
        const findings = {
            fileClusters: [
                { files: ["src/a.ts"], label: "Auth", reason: "Touches login" },
            ],
        };

        const result = Comments.build({
            author: "vadim",
            findings,
            focusPoints: [],
            knownFiles: new Set(["src/a.ts"]),
        });

        expect(result.comments).toEqual([
            {
                author: "vadim",
                filePath: "src/a.ts",
                hunk: 1,
                rationale: "Touches login",
                summary: "[cluster] Auth",
            },
        ]);
        expect(result.skipped).toEqual([]);
    });

    it("skips a cluster file that isn't in the loaded diff", () => {
        const findings = {
            fileClusters: [
                {
                    files: ["src/missing.ts"],
                    label: "Auth",
                    reason: "Touches login",
                },
            ],
        };

        const result = Comments.build({
            author: "vadim",
            findings,
            focusPoints: [],
            knownFiles: new Set(["src/a.ts"]),
        });

        expect(result.comments).toEqual([]);
        expect(result.skipped).toEqual([
            'cluster "Auth": src/missing.ts (not in the loaded Hunk diff)',
        ]);
    });

    it("turns a focus point with a line into a line comment", () => {
        const focusPoints = [
            { file: "src/a.ts", line: 12, reason: "Missing null check" },
        ];

        const result = Comments.build({
            author: "vadim",
            findings: {},
            focusPoints,
            knownFiles: new Set(["src/a.ts"]),
        });

        expect(result.comments).toEqual([
            {
                author: "vadim",
                filePath: "src/a.ts",
                newLine: 12,
                summary: "Missing null check",
            },
        ]);
    });

    it("notes the flagged range when a focus point spans more than one line", () => {
        const focusPoints = [
            {
                endLine: 20,
                file: "src/a.ts",
                line: 12,
                reason: "Duplicated logic",
            },
        ];

        const result = Comments.build({
            author: "vadim",
            findings: {},
            focusPoints,
            knownFiles: new Set(["src/a.ts"]),
        });

        expect(result.comments).toEqual([
            {
                author: "vadim",
                filePath: "src/a.ts",
                newLine: 12,
                rationale: "Flagged range: lines 12-20.",
                summary: "Duplicated logic",
            },
        ]);
    });

    it("falls back to a file-level comment when a focus point has no line", () => {
        const focusPoints = [{ file: "src/a.ts", reason: "Needs a test" }];

        const result = Comments.build({
            author: "vadim",
            findings: {},
            focusPoints,
            knownFiles: new Set(["src/a.ts"]),
        });

        expect(result.comments).toEqual([
            {
                author: "vadim",
                filePath: "src/a.ts",
                hunk: 1,
                summary: "Needs a test",
            },
        ]);
    });

    it("skips a focus point whose file isn't in the loaded diff", () => {
        const focusPoints = [
            { file: "src/missing.ts", reason: "Needs a test" },
        ];

        const result = Comments.build({
            author: "vadim",
            findings: {},
            focusPoints,
            knownFiles: new Set(["src/a.ts"]),
        });

        expect(result.comments).toEqual([]);
        expect(result.skipped).toEqual([
            "focus point in src/missing.ts (not in the loaded Hunk diff)",
        ]);
    });
});
