import { describe, expect, it } from "vitest";
import type { PullRequestDetails } from "../../shared/git/github.js";
import type { Note } from "./notes.js";
import { ReviewPrompt } from "./prompt.js";

const PULL_REQUEST: PullRequestDetails = {
    author: "ada",
    baseRefName: "main",
    body: "",
    checks: [],
    comments: [{ author: "bob", body: "Rename this", location: "app.ts:4" }],
    headRefName: "widget",
    headSha: "abc123",
    isDraft: false,
    isFork: false,
    labels: ["feature"],
    number: 7,
    state: "OPEN",
    title: "Add widget",
    url: "https://github.com/acme/app/pull/7",
};

describe("ReviewPrompt.build", () => {
    it("includes the instructions, pull request, discussion and diff", () => {
        const result = ReviewPrompt.build(subject());

        expect(result).toContain(
            "<instructions>\nCheck style.\n</instructions>"
        );
        expect(result).toContain("Labels: feature\nChecks: none");
        expect(result).toContain("Description:\n(empty)");
        expect(result).toContain("bob on app.ts:4: Rename this");
        expect(result).toContain("          1 + new");
        expect(result).not.toContain("your_previous_comments");
    });

    it("gives a local branch's commits instead of a pull request", () => {
        const result = ReviewPrompt.build(
            subject({
                target: {
                    branch: {
                        base: "origin/main",
                        baseSha: "aaa",
                        branch: "widget",
                        changedFiles: 0,
                        headSha: "bbb",
                        log: "bbb Add widget",
                    },
                    kind: "branch",
                },
            })
        );

        expect(result).toContain("Review the branch widget");
        expect(result).toContain("at commit bbb");
        expect(result).toContain("Commits:\nbbb Add widget");
        expect(result).not.toContain("<pull_request>");
        expect(result).not.toContain("<discussion>");
    });

    it("numbers the reviewer's previous comments and marks dismissed and resolved ones", () => {
        const result = ReviewPrompt.build(
            subject({
                previous: [
                    note({ summary: "First" }),
                    note({ status: "dismissed", summary: "Second" }),
                    note({
                        resolved: {
                            at: "2026-01-02T03:04:05.000Z",
                            outcome: "wontFix",
                        },
                        summary: "Third",
                    }),
                ],
            })
        );

        expect(result).toContain(
            "1. app.ts:1: First\n2. app.ts:1 (dismissed): Second\n3. app.ts:1 (won't fix): Third"
        );
    });

    it("puts the user's replies under the comment they answer", () => {
        const first = note({ key: "first", summary: "Why widen this?" });
        const second = note({ key: "second", summary: "Rename it" });
        const reply = note({
            author: "user",
            key: "reply",
            parentKey: "first",
            source: "user",
            summary: "This is intentional.",
        });

        const result = ReviewPrompt.build(
            subject({
                notes: [first, second, reply],
                previous: [first, second],
            })
        );

        expect(result).toContain(
            "1. app.ts:1: Why widen this?\n   Reply from the user: This is intentional.\n2. app.ts:1: Rename it"
        );
    });
});

describe("ReviewPrompt.schema", () => {
    it("offers an edit only to reviewers that can make one", () => {
        const withEdit = ReviewPrompt.schema(
            subject({ editsPullRequest: true })
        );
        const withoutEdit = ReviewPrompt.schema(subject());

        expect(withEdit.properties).toHaveProperty("pullRequestEdit");
        expect(withEdit.required).toContain("pullRequestEdit");
        expect(withoutEdit.properties).not.toHaveProperty("pullRequestEdit");
        expect(withoutEdit.required).not.toContain("pullRequestEdit");
    });

    it("asks what was resolved only when there are previous comments", () => {
        const again = ReviewPrompt.schema(subject({ previous: [note()] }));
        const first = ReviewPrompt.schema(subject());

        expect(again.properties).toHaveProperty("resolved");
        expect(first.properties).not.toHaveProperty("resolved");
    });
});

function subject(
    fields: Partial<Parameters<typeof ReviewPrompt.build>[0]> = {}
): Parameters<typeof ReviewPrompt.build>[0] {
    return {
        editsPullRequest: false,
        files: [{ patch: "@@ -0,0 +1 @@\n+new", path: "app.ts" }],
        instructions: "Check style.",
        labels: [],
        notes: [],
        previous: [],
        target: {
            kind: "pullRequest",
            pullRequest: PULL_REQUEST,
            viewer: "ada",
        },
        ...fields,
    };
}

function note(fields: Partial<Note> = {}): Note {
    return {
        author: "style",
        createdAt: "2026-01-02T03:04:05.000Z",
        details: null,
        key: "key",
        line: 1,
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
