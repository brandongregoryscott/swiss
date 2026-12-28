import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PullRequestDetails } from "../../shared/git/github.js";
import type { Note } from "./notes.js";
import type { ReviewResult } from "./reviewer-run.js";
import type { Reviewer } from "./reviewers.js";
import { UserError } from "../../shared/errors.js";
import { Exec } from "../../shared/exec.js";
import { GitHub } from "../../shared/git/github.js";
import { Checkout } from "./checkout.js";
import { PullRequestEdits } from "./pull-request-edit.js";
import { ReviewStore } from "./review-store.js";
import { Review } from "./review.js";
import { ReviewerRun } from "./reviewer-run.js";
import { HunkSession } from "./session.js";

const FILES = [{ patch: "@@ -0,0 +1 @@\n+new", path: "app.ts" }];
const PULL_REQUEST = {
    author: "ada",
    body: "",
    checks: [],
    comments: [],
    headSha: "abc123",
    labels: [],
    number: 7,
    state: "OPEN",
} as Partial<PullRequestDetails> as PullRequestDetails;
const REPO = { host: "github.com", name: "app", owner: "acme" };

let closeHunk: () => void;
let dataDir: string;
let session: HunkSession;
let store: ReviewStore;

beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "swiss-hunk-"));
    store = ReviewStore.forPullRequest(dataDir, REPO, 7);
    session = new HunkSession("one");
    vi.spyOn(session, "files").mockResolvedValue(FILES);
    vi.spyOn(HunkSession, "find").mockResolvedValue(session);
    vi.spyOn(GitHub, "token").mockResolvedValue("token");
    vi.spyOn(GitHub, "listLabels").mockResolvedValue([]);
    vi.spyOn(GitHub, "pullRequestDetails").mockResolvedValue(PULL_REQUEST);
    vi.spyOn(Exec, "interactive").mockImplementation(() => {
        store.savePid(42);
        return new Promise((resolve) => {
            closeHunk = resolve;
        });
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dataDir, { force: true, recursive: true });
});

describe("Review.open", () => {
    it("puts saved notes back, with replies on the notes they answer", async () => {
        const parent = note({ key: "parent" });
        const reply = note({
            key: "reply",
            parentKey: "parent",
            source: "user",
            summary: "Agreed",
        });
        store.saveFiles(FILES);
        store.updateNotes(() => [parent, reply]);
        const add = vi
            .spyOn(session, "add")
            .mockResolvedValueOnce(["mcp:1"])
            .mockResolvedValueOnce(["mcp:2"]);

        const opened = review([]).open();
        await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(2));
        closeHunk();

        expect(await opened).toEqual([]);
        expect(store.isReady()).toBe(true);
        expect(add).toHaveBeenNthCalledWith(1, [
            expect.objectContaining({
                author: "style",
                location: { line: 1, side: "new" },
            }),
        ]);
        expect(add).toHaveBeenNthCalledWith(2, [
            expect.objectContaining({
                author: "you",
                location: { replyTo: "mcp:1" },
            }),
        ]);
    });

    it("adds a reviewer's comments even when another fails", async () => {
        const remove = stubCheckout();
        const add = vi.spyOn(session, "add").mockResolvedValue(["mcp:1"]);
        vi.spyOn(ReviewerRun, "start").mockImplementation((options) =>
            options.reviewer.name === "style"
                ? Promise.resolve(result())
                : Promise.reject(new UserError("Out of credit"))
        );

        const opened = review([reviewer("style"), reviewer("security")]).open();
        await vi.waitFor(() =>
            expect(store.reports().map(({ status }) => status)).toEqual([
                "failed",
                "done",
            ])
        );
        closeHunk();

        expect(await opened).toEqual(["security failed: Out of credit"]);
        // Held for the extension to add, since its file may not be showing.
        expect(add).not.toHaveBeenCalled();
        expect(store.notes()).toMatchObject([
            { author: "style", isHeld: true, line: 1, summary: "Hm" },
        ]);
        expect(remove).toHaveBeenCalledOnce();
    });

    it("stops reviewers when Hunk closes", async () => {
        const remove = stubCheckout();
        const start = vi.spyOn(ReviewerRun, "start").mockImplementation(
            ({ signal }) =>
                new Promise((_, reject) => {
                    signal.addEventListener("abort", () =>
                        reject(new UserError("Aborted"))
                    );
                })
        );

        const opened = review([reviewer("style")]).open();
        await vi.waitFor(() => expect(start).toHaveBeenCalled());
        closeHunk();

        expect(await opened).toEqual([
            "style was still running, so it was stopped",
        ]);
        expect(store.reports()).toMatchObject([{ status: "stopped" }]);
        expect(remove).toHaveBeenCalledOnce();
    });

    it("runs reviewers asked for while Hunk is open, sharing one checkout", async () => {
        const remove = stubCheckout();
        vi.stubEnv("SWISS_REVIEWER_AGENTS_DIR", dataDir);
        for (const name of ["security", "style"]) {
            writeFileSync(
                path.join(dataDir, `${name}.md`),
                `---\ndescription: ${name}\n---\n\nCheck it.\n`
            );
        }
        vi.spyOn(session, "add").mockResolvedValue(["mcp:1"]);
        vi.spyOn(ReviewerRun, "start").mockResolvedValue(result());

        const opened = review([]).open();
        for (const [index, name] of ["style", "security"].entries()) {
            await vi.waitFor(() => expect(Exec.interactive).toHaveBeenCalled());
            store.requestReviewers([name]);
            await vi.waitFor(() =>
                expect(
                    store.reports().filter(({ status }) => status === "done")
                ).toHaveLength(index + 1)
            );
        }
        closeHunk();

        expect(await opened).toEqual([]);
        expect(Checkout.create).toHaveBeenCalledOnce();
        expect(remove).toHaveBeenCalledOnce();
        vi.unstubAllEnvs();
    });

    it("reviews a local branch without GitHub", async () => {
        const remove = stubCheckout();
        const apply = stubEdit();

        const opened = new Review({
            cacheDir: dataDir,
            clones: [],
            repo: REPO,
            reviewers: [reviewer("risk")],
            store,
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
        }).open();
        await vi.waitFor(() =>
            expect(store.reports()).toMatchObject([
                { headSha: "bbb", status: "done" },
            ])
        );
        closeHunk();

        expect(await opened).toEqual([]);
        expect(Exec.interactive).toHaveBeenCalledWith(
            "hunk",
            expect.arrayContaining(["diff", "aaa", "bbb"]),
            expect.anything()
        );
        expect(Checkout.create).toHaveBeenCalledWith(
            expect.objectContaining({ sha: "bbb" })
        );
        expect(store.pullRequest()).toBeNull();
        expect(store.reviewed()).toMatchObject({ branch: "widget" });
        expect(GitHub.token).not.toHaveBeenCalled();
        expect(GitHub.listLabels).not.toHaveBeenCalled();
        expect(apply).not.toHaveBeenCalled();
        expect(remove).toHaveBeenCalledOnce();
    });

    it("edits the viewer's own pull request", async () => {
        stubCheckout();
        const apply = stubEdit();

        const opened = review([reviewer("risk")], "ada").open();
        await vi.waitFor(() => expect(apply).toHaveBeenCalledOnce());
        closeHunk();

        expect(await opened).toEqual([]);
    });

    it("gives a reviewer the current description, but the commit that was opened", async () => {
        stubCheckout();
        const apply = stubEdit();
        vi.mocked(GitHub.pullRequestDetails).mockResolvedValue({
            ...PULL_REQUEST,
            body: "Risk: 1",
            headSha: "def456",
            labels: ["risk: low"],
        });

        const opened = review([reviewer("risk")]).open();
        await vi.waitFor(() => expect(apply).toHaveBeenCalledOnce());
        closeHunk();
        await opened;

        expect(ReviewerRun.start).toHaveBeenCalledWith(
            expect.objectContaining({
                prompt: expect.stringMatching(
                    /at commit abc123[\s\S]*Description:\nRisk: 1/
                ),
            })
        );
        expect(apply).toHaveBeenCalledWith(
            expect.objectContaining({
                pullRequest: expect.objectContaining({
                    labels: ["risk: low"],
                }),
            })
        );
    });

    it("shows why the pull request wasn't edited, and keeps the review", async () => {
        stubCheckout();
        stubEdit().mockRejectedValue(new UserError("The text is gone"));

        const opened = review([reviewer("risk")]).open();
        await vi.waitFor(() =>
            expect(store.reports()).toMatchObject([
                {
                    error: "risk couldn't update the pull request: The text is gone",
                    status: "done",
                    summary: "Fine",
                },
            ])
        );
        closeHunk();

        expect(await opened).toEqual([
            "risk couldn't update the pull request: The text is gone",
        ]);
    });

    it("says so when a reviewer that should return an edit doesn't", async () => {
        stubCheckout();
        const apply = stubEdit();
        vi.mocked(ReviewerRun.start).mockResolvedValue(result());

        const opened = review([reviewer("risk")]).open();
        await vi.waitFor(() =>
            expect(store.reports()).toMatchObject([
                { error: expect.stringContaining("didn't return an edit") },
            ])
        );
        closeHunk();
        await opened;

        expect(apply).not.toHaveBeenCalled();
    });

    it("doesn't edit someone else's, even when a reviewer returns an edit", async () => {
        const remove = stubCheckout();
        const apply = stubEdit();

        const opened = review([reviewer("risk")], "bob").open();
        await vi.waitFor(() =>
            expect(store.reports()).toMatchObject([{ status: "done" }])
        );
        closeHunk();
        await opened;

        expect(remove).toHaveBeenCalledOnce();
        expect(apply).not.toHaveBeenCalled();
    });
});

function stubCheckout() {
    const checkout = new Checkout("/checkout");
    vi.spyOn(Checkout, "create").mockResolvedValue(checkout);
    return vi.spyOn(checkout, "remove").mockResolvedValue();
}

function stubEdit() {
    vi.spyOn(session, "add").mockResolvedValue([]);
    vi.spyOn(ReviewerRun, "start").mockResolvedValue({
        ...result(),
        pullRequestEdit: {
            addLabels: [],
            find: "",
            removeLabels: [],
            replace: "Risk: 2",
        },
    });
    return vi.spyOn(PullRequestEdits, "apply").mockResolvedValue();
}

function review(reviewers: Reviewer[], viewer = "ada"): Review {
    return new Review({
        cacheDir: dataDir,
        clones: [],
        repo: REPO,
        reviewers,
        store,
        target: {
            kind: "pullRequest",
            pullRequest: PULL_REQUEST,
            viewer,
        },
    });
}

function result(): ReviewResult {
    return {
        comments: [{ file: "app.ts", line: 1, summary: "Hm" }],
        summary: "Fine",
    };
}

function reviewer(name: string): Reviewer {
    return {
        commentPrefix: null,
        description: name,
        editsPullRequest: name === "risk",
        effort: null,
        instructionsPath: null,
        model: null,
        name,
        path: `/reviewers/${name}.md`,
        prompt: "Review it.",
        tools: ["Read"],
    };
}

function note(fields: Partial<Note>): Note {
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
