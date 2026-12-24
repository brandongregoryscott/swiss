import { compact, isEmpty, partition, sortBy } from "lodash-es";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import type {
    GitHubRepo,
    PullRequestDetails,
} from "../../shared/git/github.js";
import type { Note } from "./notes.js";
import type { FilePatch } from "./patch.js";
import type { ReviewedPullRequest, ReviewReport } from "./review-store.js";
import type { ReviewResult } from "./reviewer-run.js";
import type { Reviewer } from "./reviewers.js";
import { isExternalFailure, UserError } from "../../shared/errors.js";
import { Exec } from "../../shared/exec.js";
import { GitHub } from "../../shared/git/github.js";
import { Checkout } from "./checkout.js";
import { Notes } from "./notes.js";
import { ReviewPrompt } from "./prompt.js";
import { PullRequestEdits } from "./pull-request-edit.js";
import { ReviewComments } from "./review-comments.js";
import { ReviewStore } from "./review-store.js";
import { ReviewerRun } from "./reviewer-run.js";
import { Reviewers } from "./reviewers.js";
import { HunkSession } from "./session.js";
import { ViewedSync } from "./viewed-sync.js";

type ReviewOptions = {
    cacheDir: string;
    clones: string[];
    pullRequest: PullRequestDetails;
    repo: GitHubRepo;
    reviewers: Reviewer[];
    store: ReviewStore;
    viewer: string;
};

type RunContext = {
    checkout: Checkout;
    files: FilePatch[];
    labels: string[];
    session: HunkSession;
};

const CONNECT_TIMEOUT_MS = 2 * 60 * 1000;
const EXTENSION = path.resolve(
    import.meta.dirname,
    "../../../hunk-extensions/swiss-review.tsx"
);
const POLL_MS = 250;
const STOP_SIGNALS = ["SIGHUP", "SIGTERM"] as const;

class Review {
    readonly #options: ReviewOptions;
    readonly #problems: string[] = [];
    readonly #stop = new AbortController();

    constructor(options: ReviewOptions) {
        this.#options = options;
    }

    static async isOpen(store: ReviewStore): Promise<boolean> {
        const pid = store.pid();
        return pid != null && (await HunkSession.find(pid)) != null;
    }

    async open(): Promise<string[]> {
        const { clones, pullRequest, repo, reviewers, store, viewer } =
            this.#options;
        const reviewed = {
            branch: pullRequest.headRefName,
            clones,
            headSha: pullRequest.headSha,
            isFork: pullRequest.isFork,
            isYours: pullRequest.author === viewer,
            number: pullRequest.number,
            repo,
            title: pullRequest.title,
        };
        store.savePullRequest(reviewed);
        store.updateNotes(Notes.detach);
        store.clearPid();
        store.stopReports();
        for (const reviewer of reviewers) {
            this.#report(reviewer, { error: null, status: "running" });
        }
        const stop = () => this.#stop.abort();
        for (const signal of STOP_SIGNALS) {
            process.once(signal, stop);
        }
        const token = await GitHub.token(repo.host);
        const reviewing = this.#run();
        reviewing.catch(() => this.#stop.abort());
        try {
            await Exec.interactive(
                "hunk",
                [
                    "--extension",
                    EXTENSION,
                    "gh",
                    "pr",
                    String(pullRequest.number),
                    "--repo",
                    `${repo.host}/${repo.owner}/${repo.name}`,
                    "--no-watch",
                    "--",
                    "--agent-notes",
                ],
                {
                    env: {
                        GH_TOKEN: token,
                        [ReviewStore.ENVIRONMENT_VARIABLE]: store.directory,
                    },
                    signal: this.#stop.signal,
                }
            );
        } finally {
            this.#stop.abort();
            await reviewing;
            for (const signal of STOP_SIGNALS) {
                process.off(signal, stop);
            }
            await this.#flushViewed(reviewed);
        }
        return this.#problems;
    }

    async #addComments(
        reviewer: Reviewer,
        result: ReviewResult,
        previous: Note[],
        context: RunContext
    ): Promise<void> {
        const { pullRequest, store } = this.#options;
        const { files, session } = context;
        const { placed, unplaced } = ReviewComments.place(
            reviewer.name,
            result.comments,
            files
        );
        await session.add(placed);
        this.#report(reviewer, {
            fileClusters: result.fileClusters ?? [],
            headSha: pullRequest.headSha,
            status: "done",
            summary: result.summary,
            unplaced,
        });
        const notes = store.notes();
        for (const number of result.resolved ?? []) {
            const note = notes.find(
                ({ key }) => key === previous[number - 1]?.key
            );
            if (
                note?.sessionNoteId != null &&
                note.status === "placed" &&
                !Notes.hasReplies(notes, note)
            ) {
                await session.remove(note.sessionNoteId);
            }
        }
    }

    #canEdit(reviewer: Reviewer): boolean {
        const { pullRequest, viewer } = this.#options;
        return reviewer.editsPullRequest && pullRequest.author === viewer;
    }

    async #connect(): Promise<HunkSession> {
        const { signal } = this.#stop;
        const deadline = Date.now() + CONNECT_TIMEOUT_MS;
        while (Date.now() < deadline) {
            const pid = this.#options.store.pid();
            const session = pid == null ? null : await HunkSession.find(pid);
            if (session != null) {
                return session;
            }
            await setTimeout(POLL_MS, undefined, { signal });
        }
        throw new UserError(
            "Hunk never reported that the review opened, so notes can't be saved or added"
        );
    }

    #fail(reviewers: Reviewer[], error: unknown): void {
        const isStopped = this.#stop.signal.aborted;
        if (!isStopped && !isExternalFailure(error)) {
            throw error;
        }
        const reason = (error as Error).message;
        for (const reviewer of reviewers) {
            this.#report(
                reviewer,
                isStopped
                    ? { status: "stopped" }
                    : { error: reason, status: "failed" }
            );
            this.#problems.push(
                isStopped
                    ? `${reviewer.name} was still running, so it was stopped`
                    : `${reviewer.name} failed: ${reason}`
            );
        }
    }

    async #flushViewed(pullRequest: ReviewedPullRequest): Promise<void> {
        try {
            await ViewedSync.flush(this.#options.store, pullRequest);
        } catch (error) {
            if (!isExternalFailure(error)) {
                throw error;
            }
            this.#problems.push(
                `Some viewed files didn't sync with GitHub, so they'll sync next time you open this: ${error.message}`
            );
        }
    }

    #report(reviewer: Reviewer, fields: Partial<ReviewReport>): void {
        this.#options.store.updateReport(reviewer.name, fields);
    }

    async #restore(session: HunkSession, files: FilePatch[]): Promise<void> {
        const { store } = this.#options;
        const before = store.files();
        const notes = store.updateNotes((saved) =>
            Notes.carry(saved, before, files)
        );
        store.saveFiles(files);
        const ids = new Map<string, string>();
        let waiting = sortBy(
            notes.filter(
                ({ sessionNoteId, status }) =>
                    sessionNoteId == null && status === "placed"
            ),
            "createdAt"
        );
        while (!isEmpty(waiting)) {
            const [ready, later] = partition(
                waiting,
                ({ parentKey }) => parentKey == null || ids.has(parentKey)
            );
            if (isEmpty(ready)) {
                return;
            }
            const added = await session.add(
                ready.map((note) => ({
                    author: note.source === "user" ? "you" : note.author,
                    details: note.details,
                    location:
                        note.parentKey == null
                            ? { line: note.line, side: note.side }
                            : { replyTo: ids.get(note.parentKey)! },
                    path: note.path!,
                    summary: note.summary,
                }))
            );
            for (const [index, note] of ready.entries()) {
                ids.set(note.key, added[index]!);
            }
            waiting = later;
        }
    }

    async #run(): Promise<void> {
        const { cacheDir, clones, pullRequest, repo, reviewers } =
            this.#options;
        const { signal } = this.#stop;
        let checkout: Checkout | null = null;
        let pending = reviewers;
        try {
            const session = await this.#connect();
            const files = await session.files();
            await this.#restore(session, files);
            if (isEmpty(reviewers)) {
                return;
            }
            const needsLabels = reviewers.some((reviewer) =>
                this.#canEdit(reviewer)
            );
            const labels = needsLabels ? await GitHub.listLabels(repo) : [];
            checkout = await Checkout.create({
                cacheDir,
                clones,
                repo,
                sha: pullRequest.headSha,
                signal,
            });
            const context = { checkout, files, labels, session };
            pending = [];
            await Promise.all(
                reviewers.map((reviewer) =>
                    this.#runReviewer(reviewer, context).catch(
                        (error: unknown) => this.#fail([reviewer], error)
                    )
                )
            );
        } catch (error) {
            if (isEmpty(reviewers) && !signal.aborted) {
                this.#problems.push(
                    `Your saved notes weren't put back: ${(error as Error).message}`
                );
            }
            this.#fail(pending, error);
        } finally {
            await checkout?.remove();
        }
    }

    async #runReviewer(reviewer: Reviewer, context: RunContext): Promise<void> {
        const { pullRequest, repo, store, viewer } = this.#options;
        const notes = store.notes();
        const previous = notes.filter(
            ({ author, parentKey, source, status }) =>
                author === reviewer.name &&
                parentKey == null &&
                source === "agent" &&
                status !== "lost"
        );
        const subject = {
            editsPullRequest: this.#canEdit(reviewer),
            files: context.files,
            instructions: await Reviewers.instructions(reviewer),
            labels: context.labels,
            notes,
            previous,
            pullRequest,
        };
        const result = await ReviewerRun.start({
            directory: context.checkout.directory,
            prompt: ReviewPrompt.build(subject),
            reviewer,
            schema: ReviewPrompt.schema(subject),
            signal: this.#stop.signal,
        });
        await this.#addComments(reviewer, result, previous, context);
        if (result.pullRequestEdit != null && subject.editsPullRequest) {
            try {
                await PullRequestEdits.apply({
                    edit: result.pullRequestEdit,
                    labels: context.labels,
                    pullRequest,
                    repo,
                    viewer,
                });
            } catch (error) {
                if (!(error instanceof UserError)) {
                    throw error;
                }
                this.#problems.push(
                    `${reviewer.name} couldn't update the pull request: ${error.message}`
                );
            }
        }
    }
}

export { Review };
