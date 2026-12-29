import { first } from "lodash-es";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "./notes.js";
import { CommandError } from "../../shared/exec.js";
import { GitHub } from "../../shared/git/github.js";
import { ReviewStore } from "./review-store.js";
import { Reviewers } from "./reviewers.js";
import { Submission } from "./submission.js";

const REPO = { host: "github.com", name: "app", owner: "acme" };
const PULL_REQUEST = {
    branch: "widget",
    clones: [],
    headSha: "abc",
    isFork: false,
    isYours: false,
    number: 7,
    repo: REPO,
    title: "Add widgets",
};

let dataDir: string;
let store: ReviewStore;

beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "swiss-hunk-"));
    store = ReviewStore.forPullRequest(dataDir, REPO, 7);
    store.saveFiles([{ patch: "@@ -1 +1 @@\n-old\n+new\n", path: "app.ts" }]);
    vi.spyOn(GitHub, "pullRequestHead").mockResolvedValue("abc");
    vi.spyOn(Reviewers, "list").mockResolvedValue([
        Reviewers.parse(
            "/style.md",
            '---\ndescription: Style\ncommentPrefix: "[StyleBot]"\n---\nCheck style.'
        ),
        Reviewers.parse("/plain.md", "---\ndescription: Plain\n---\nCheck it."),
    ]);
});

afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dataDir, { force: true, recursive: true });
});

describe("Submission.candidates", () => {
    it("offers your notes first, without posted or lost ones", () => {
        const notes = [
            note({ key: "agent", source: "agent" }),
            note({ key: "posted", postedAt: "2026-01-02T03:04:05.000Z" }),
            note({ key: "lost", status: "lost" }),
            note({ key: "reply", parentKey: "agent" }),
            note({ key: "yours" }),
        ];

        const candidates = Submission.candidates(notes);

        expect(candidates.map(({ key }) => key)).toEqual([
            "yours",
            "agent",
            "reply",
        ]);
    });
});

describe("Submission.post", () => {
    it("posts against the commit you read, and marks only those notes posted", async () => {
        const createReview = stubCreate();
        const picked = note({ details: "It breaks.", key: "one" });
        const removed = note({ key: "two", side: "old" });
        store.updateNotes(() => [picked, removed, note({ key: "three" })]);

        await post([picked, removed]);

        expect(createReview).toHaveBeenCalledWith(REPO, 7, {
            body: "Nice",
            comments: [
                {
                    body: "Why?\n\nIt breaks.",
                    line: 1,
                    path: "app.ts",
                    side: "new",
                },
                { body: "Why?", line: 1, path: "app.ts", side: "old" },
            ],
            commitSha: "abc",
            event: "COMMENT",
        });
        expect(store.notes().map(({ postedAt }) => postedAt != null)).toEqual([
            true,
            true,
            false,
        ]);
    });

    it("puts a note outside GitHub's diff in the body", async () => {
        const createReview = stubCreate();
        const outside = note({ line: 90 });
        store.updateNotes(() => [outside]);

        await post([outside]);

        expect(first(createReview.mock.calls)![2]).toMatchObject({
            body: "Nice\n\n**app.ts:90**\n\nWhy?",
            comments: [],
        });
    });

    it("quotes what a reply answers", async () => {
        const createReview = stubCreate();
        const reply = note({
            key: "reply",
            parentKey: "agent",
            summary: "Yes",
        });
        store.updateNotes(() => [
            note({ details: "Line two", key: "agent", source: "agent" }),
            reply,
        ]);

        await post([reply]);

        expect(first(first(createReview.mock.calls)![2].comments)!.body).toBe(
            "> Why?\n>\n> Line two\n\nYes"
        );
    });

    it("prefixes comments from reviewers that have a prefix, but not yours", async () => {
        const createReview = stubCreate();
        const notes = [
            note({ author: "style", key: "style", source: "agent" }),
            note({
                author: "style",
                key: "repeated",
                source: "agent",
                summary: "[StyleBot] Why?",
            }),
            note({ author: "plain", key: "plain", source: "agent" }),
            note({ key: "reply", parentKey: "style", summary: "Agreed" }),
            note({
                author: "style",
                key: "outside",
                line: 90,
                source: "agent",
            }),
        ];
        store.updateNotes(() => notes);

        await post(notes);

        const result = first(createReview.mock.calls)![2];
        expect(result.body).toBe("Nice\n\n**app.ts:90**\n\n[StyleBot]\n\nWhy?");
        expect(result.comments.map(({ body }) => body)).toEqual([
            "[StyleBot]\n\nWhy?",
            "[StyleBot]\n\nWhy?",
            "Why?",
            "> [StyleBot]\n>\n> Why?\n\nAgreed",
        ]);
    });

    it("posts nothing after new commits, or when a note was edited", async () => {
        const createReview = stubCreate();
        const picked = note({});
        store.updateNotes(() => [{ ...picked, summary: "Edited" }]);

        await expect(post([picked])).rejects.toThrow("changed while");
        store.updateNotes(() => [picked]);
        vi.mocked(GitHub.pullRequestHead).mockResolvedValue("def");
        await expect(post([picked])).rejects.toThrow("New commits");

        expect(createReview).not.toHaveBeenCalled();
    });

    it("forgets the selection once it's posted", async () => {
        stubCreate();
        const picked = note({});
        store.updateNotes(() => [picked]);
        store.saveSelection({ key: true });

        await post([picked]);

        expect(store.selection()).toEqual({});
    });

    it("keeps the selection when GitHub refuses the review", async () => {
        stubCreate().mockRejectedValue(new CommandError("HTTP 422"));
        const picked = note({});
        store.updateNotes(() => [picked]);
        store.saveSelection({ key: true });

        await expect(post([picked])).rejects.toThrow("422");

        expect(store.selection()).toEqual({ key: true });
    });

    it("leaves notes unposted when GitHub refuses the review", async () => {
        stubCreate().mockRejectedValue(new CommandError("HTTP 422"));
        const picked = note({});
        store.updateNotes(() => [picked]);

        await expect(post([picked])).rejects.toThrow("422");

        expect(store.notes()).toEqual([picked]);
    });
});

function note(fields: Partial<Note>): Note {
    return {
        author: "you",
        createdAt: "2026-01-02T03:04:05.000Z",
        details: null,
        key: "key",
        line: 1,
        parentKey: null,
        path: "app.ts",
        sessionNoteId: null,
        side: "new",
        source: "user",
        status: "placed",
        summary: "Why?",
        ...fields,
    };
}

function post(notes: Note[]): Promise<void> {
    return Submission.post({
        body: "Nice ",
        event: "COMMENT",
        notes,
        pullRequest: PULL_REQUEST,
        store,
    });
}

function stubCreate() {
    return vi.spyOn(GitHub, "createReview").mockResolvedValue();
}
