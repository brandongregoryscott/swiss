import { isEmpty } from "lodash-es";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import type { GitHubRepo } from "../../shared/git/github.js";
import type { Note } from "./notes.js";
import type { FilePatch } from "./patch.js";
import type {
    ReviewedBranch,
    ReviewedPullRequest,
    ReviewReport,
} from "./review-store.js";
import type { ReviewResult } from "./reviewer-run.js";
import type { Reviewer } from "./reviewers.js";
import type { ReviewTarget } from "./target.js";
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
import { Threads } from "./threads.js";
import { ViewedSync } from "./viewed-sync.js";

type ReviewOptions = {
    cacheDir: string;
    clones: string[];
    repo: GitHubRepo;
    reviewers: Reviewer[];
    store: ReviewStore;
    target: ReviewTarget;
};

type SessionContext = {
    files: FilePatch[];
    session: HunkSession;
};

type RunContext = {
    checkout: Checkout;
    labels: string[];
} & SessionContext;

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
    readonly #running = new Set<string>();
    readonly #stop = new AbortController();
    #checkout: null | Promise<Checkout> = null;

    constructor(options: ReviewOptions) {
        this.#options = options;
    }

    static async isOpen(store: ReviewStore): Promise<boolean> {
        const pid = store.pid();
        return pid != null && (await HunkSession.find(pid)) != null;
    }

    async open(): Promise<string[]> {
        const { repo, reviewers, store, target } = this.#options;
        store.saveReviewed(this.#reviewed());
        store.updateNotes(Notes.detach);
        store.clearPid();
        store.clearReady();
        store.stopReports();
        store.takeRequestedReviewers();
        this.#markRunning(reviewers);
        const stop = () => this.#stop.abort();
        for (const signal of STOP_SIGNALS) {
            process.once(signal, stop);
        }
        const token =
            target.kind === "branch"
                ? undefined
                : await GitHub.token(repo.host);
        const reviewing = this.#run(reviewers);
        reviewing.catch(() => this.#stop.abort());
        try {
            await Exec.interactive(
                "hunk",
                [
                    "--extension",
                    EXTENSION,
                    ...(target.kind === "branch"
                        ? [
                              "diff",
                              target.branch.baseSha,
                              target.branch.headSha,
                              "--no-watch",
                          ]
                        : [
                              "gh",
                              "pr",
                              String(target.pullRequest.number),
                              "--repo",
                              `${repo.host}/${repo.owner}/${repo.name}`,
                              "--no-watch",
                              "--",
                          ]),
                    "--agent-notes",
                ],
                {
                    env: {
                        ...(token == null ? {} : { GH_TOKEN: token }),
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
            const pullRequest = store.pullRequest();
            if (pullRequest != null) {
                await this.#flushViewed(pullRequest);
            }
        }
        return this.#problems;
    }

    async #addComments(
        reviewer: Reviewer,
        result: ReviewResult,
        previous: Note[],
        context: RunContext
    ): Promise<void> {
        const { store } = this.#options;
        const { files, session } = context;
        const { placed, unplaced } = ReviewComments.place(
            reviewer.name,
            result.comments,
            files
        );
        // The extension puts them in Hunk. A comment can only be added while its file is showing, and
        // only the extension knows which are.
        store.updateNotes((notes) => [...notes, ...Notes.hold(placed)]);
        this.#report(reviewer, {
            fileClusters: result.fileClusters ?? [],
            headSha: this.#headSha(),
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
                note.resolved == null &&
                !Notes.hasReplies(notes, note)
            ) {
                await session.remove(note.sessionNoteId);
            }
        }
    }

    #canEdit(reviewer: Reviewer): boolean {
        const { target } = this.#options;
        return (
            reviewer.editsPullRequest &&
            target.kind === "pullRequest" &&
            target.pullRequest.author === target.viewer
        );
    }

    // Shared by every reviewer, and only made once one runs.
    #checkOut(): Promise<Checkout> {
        const { cacheDir, clones, repo } = this.#options;
        this.#checkout ??= Checkout.create({
            cacheDir,
            clones,
            repo,
            sha: this.#headSha(),
            signal: this.#stop.signal,
        }).catch((error: unknown) => {
            // So the next reviewer asked for tries again.
            this.#checkout = null;
            throw error;
        });
        return this.#checkout;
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

    async #currentTarget(): Promise<ReviewTarget> {
        const { repo, target } = this.#options;
        if (target.kind === "branch") {
            return target;
        }
        const { headSha, number } = target.pullRequest;
        const pullRequest = await GitHub.pullRequestDetails(repo, number);
        return { ...target, pullRequest: { ...pullRequest, headSha } };
    }

    #fail(reviewers: Array<Pick<Reviewer, "name">>, error: unknown): void {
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

    #headSha(): string {
        const { target } = this.#options;
        return target.kind === "branch"
            ? target.branch.headSha
            : target.pullRequest.headSha;
    }

    #markRunning(reviewers: Array<Pick<Reviewer, "name">>): void {
        for (const reviewer of reviewers) {
            this.#running.add(reviewer.name);
            this.#report(reviewer, { error: null, status: "running" });
        }
    }

    #report(
        reviewer: Pick<Reviewer, "name">,
        fields: Partial<ReviewReport>
    ): void {
        this.#options.store.updateReport(reviewer.name, fields);
    }

    async #restore(session: HunkSession, files: FilePatch[]): Promise<void> {
        const { store } = this.#options;
        const before = store.files();
        const notes = store.updateNotes((saved) =>
            Notes.carry(saved, before, files)
        );
        store.saveFiles(files);
        await Threads.add(session, { notes, shown: Notes.shown(notes) });
    }

    #reviewed(): ReviewedBranch | ReviewedPullRequest {
        const { clones, repo, target } = this.#options;
        if (target.kind === "branch") {
            const { branch, headSha } = target.branch;
            return {
                branch,
                clones,
                headSha,
                isFork: false,
                number: null,
                repo,
                title: null,
            };
        }
        const { pullRequest, viewer } = target;
        return {
            branch: pullRequest.headRefName,
            clones,
            headSha: pullRequest.headSha,
            isFork: pullRequest.isFork,
            isYours: pullRequest.author === viewer,
            number: pullRequest.number,
            repo,
            title: pullRequest.title,
        };
    }

    // Runs the reviewers named up front, then any asked for from Hunk until it closes.
    async #run(reviewers: Reviewer[]): Promise<void> {
        const { store } = this.#options;
        const { signal } = this.#stop;
        const session = this.#setUp();
        const batches: Array<Promise<void>> = [];
        let failure: { error: unknown } | null = null;
        const track = (batch: Promise<void>) => {
            batches.push(
                batch.catch((error: unknown) => {
                    failure = { error };
                    this.#stop.abort();
                })
            );
        };

        track(this.#runReviewers(reviewers, session));
        try {
            await session;
        } catch (error) {
            // Reviewers report this themselves.
            if (isEmpty(reviewers) && !signal.aborted) {
                this.#fail([], error);
                this.#problems.push(
                    `Your saved notes weren't put back: ${(error as Error).message}`
                );
            }
        }
        while (!signal.aborted) {
            const names = store.takeRequestedReviewers();
            if (!isEmpty(names)) {
                track(this.#runRequested(names, session));
            }
            // Rejects when Hunk closes, which ends the loop.
            await setTimeout(POLL_MS, undefined, { signal }).catch(() => {});
        }
        await Promise.all(batches);

        const checkout = await this.#checkout?.catch(() => null);
        await checkout?.remove();
        if (failure != null) {
            throw (failure as { error: unknown }).error;
        }
    }

    async #runRequested(
        names: string[],
        session: Promise<SessionContext>
    ): Promise<void> {
        const wanted = names.filter((name) => !this.#running.has(name));
        let reviewers: Reviewer[];
        try {
            reviewers = Reviewers.named(await Reviewers.list(), wanted);
        } catch (error) {
            this.#fail(
                wanted.map((name) => ({ name })),
                error
            );
            return;
        }
        this.#markRunning(reviewers);
        await this.#runReviewers(reviewers, session);
    }

    async #runReviewer(reviewer: Reviewer, context: RunContext): Promise<void> {
        const { repo, store } = this.#options;
        const target = await this.#currentTarget();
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
            target,
        };
        const result = await ReviewerRun.start({
            directory: context.checkout.directory,
            prompt: ReviewPrompt.build(subject),
            reviewer,
            schema: ReviewPrompt.schema(subject),
            signal: this.#stop.signal,
        });
        await this.#addComments(reviewer, result, previous, context);
        if (subject.editsPullRequest && target.kind === "pullRequest") {
            try {
                if (result.pullRequestEdit == null) {
                    throw new UserError("It didn't return an edit");
                }
                await PullRequestEdits.apply({
                    edit: result.pullRequestEdit,
                    labels: context.labels,
                    pullRequest: target.pullRequest,
                    repo,
                    viewer: target.viewer,
                });
            } catch (error) {
                if (!(error instanceof UserError)) {
                    throw error;
                }
                const problem = `${reviewer.name} couldn't update the pull request: ${error.message}`;
                this.#report(reviewer, { error: problem });
                this.#problems.push(problem);
            }
        }
    }

    async #runReviewers(
        reviewers: Reviewer[],
        session: Promise<SessionContext>
    ): Promise<void> {
        const { repo } = this.#options;
        if (isEmpty(reviewers)) {
            return;
        }
        let pending = reviewers;
        try {
            const opened = await session;
            const needsLabels = reviewers.some((reviewer) =>
                this.#canEdit(reviewer)
            );
            const labels = needsLabels ? await GitHub.listLabels(repo) : [];
            const checkout = await this.#checkOut();
            const context = { ...opened, checkout, labels };
            pending = [];
            await Promise.all(
                reviewers.map((reviewer) =>
                    this.#runReviewer(reviewer, context)
                        .catch((error: unknown) =>
                            this.#fail([reviewer], error)
                        )
                        .finally(() => this.#running.delete(reviewer.name))
                )
            );
        } catch (error) {
            this.#fail(pending, error);
            for (const { name } of pending) {
                this.#running.delete(name);
            }
        }
    }

    async #setUp(): Promise<SessionContext> {
        const session = await this.#connect();
        const files = await session.files();
        await this.#restore(session, files);
        this.#options.store.markReady();
        return { files, session };
    }
}

export { Review };
