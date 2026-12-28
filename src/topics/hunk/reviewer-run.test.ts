import { describe, expect, it } from "vitest";
import type { Reviewer } from "./reviewers.js";
import { ReviewerRun } from "./reviewer-run.js";

const REVIEWER: Reviewer = {
    commentPrefix: null,
    description: "Style",
    editsPullRequest: false,
    effort: null,
    instructionsPath: null,
    model: null,
    name: "style",
    path: "/reviewers/style.md",
    prompt: "Check style.",
    tools: ["Read", "Grep"],
};

describe("ReviewerRun.args", () => {
    it("allows only the reviewer's tools", () => {
        const result = ReviewerRun.args({ reviewer: REVIEWER, schema: {} });

        expect(result).toEqual([
            "--print",
            "--output-format",
            "json",
            "--json-schema",
            "{}",
            "--restricted",
            "--strict-mcp-config",
            "--tools",
            "Read,Grep",
            "--allowedTools",
            "Read,Grep",
            "--permission-mode",
            "dontAsk",
            "--no-session-persistence",
        ]);
    });

    it("adds the model, effort and instructions directory", () => {
        const result = ReviewerRun.args({
            reviewer: {
                ...REVIEWER,
                effort: "high",
                instructionsPath: "/skills/style/SKILL.md",
                model: "opus",
            },
            schema: {},
        });

        expect(result.slice(-6)).toEqual([
            "--model",
            "opus",
            "--effort",
            "high",
            "--add-dir",
            "/skills/style",
        ]);
    });
});

describe("ReviewerRun.parse", () => {
    it("returns the structured output", () => {
        const review = { comments: [], summary: "Fine" };

        const result = ReviewerRun.parse(
            JSON.stringify({
                is_error: false,
                structured_output: review,
                subtype: "success",
            })
        );

        expect(result).toEqual(review);
    });

    it("throws what Claude Code said went wrong", () => {
        const testCases = [
            { error: "didn't return JSON", output: "Segmentation fault" },
            {
                error: "You've hit your limit",
                output: JSON.stringify({
                    is_error: true,
                    result: "You've hit your limit",
                    subtype: "success",
                }),
            },
            {
                error: "error_max_turns",
                output: JSON.stringify({
                    is_error: false,
                    subtype: "error_max_turns",
                }),
            },
        ];

        for (const { error, output } of testCases) {
            expect(() => ReviewerRun.parse(output), error).toThrow(error);
        }
    });
});
