import { describe, expect, it } from "vitest";
import { PullRequestRefs } from "./pull-request-ref.js";

describe("PullRequestRefs.parse", () => {
    it("reads every way of writing a pull request", () => {
        const repo = { host: "github.com", name: "app.js", owner: "acme" };
        const testCases = [
            { expected: { number: 12 }, text: "12" },
            { expected: { number: 12 }, text: "#12" },
            {
                expected: { number: 12, repoName: "app.js" },
                text: "app.js#12",
            },
            { expected: { number: 12, repo }, text: "acme/app.js#12" },
            {
                expected: { number: 12, repo },
                text: "https://github.com/acme/app.js/pull/12",
            },
            {
                expected: { number: 12, repo },
                text: "https://github.com/acme/app.js/pull/12/files#diff-1",
            },
            {
                expected: {
                    number: 12,
                    repo: { ...repo, host: "git.acme.dev" },
                },
                text: "https://git.acme.dev/acme/app.js/pull/12?w=1",
            },
        ];

        for (const { expected, text } of testCases) {
            expect(PullRequestRefs.parse(text), text).toEqual(expected);
        }
    });

    it("rejects anything else", () => {
        const testCases = [
            "",
            "main",
            "acme/app",
            "app#main",
            "https://github.com/acme/app/issues/12",
        ];

        for (const text of testCases) {
            expect(PullRequestRefs.parse(text), text).toBeNull();
        }
    });
});
