import { formatDistanceStrict } from "date-fns";
import { compact, isEmpty, max, maxBy, minBy, orderBy, uniq } from "lodash-es";
import { setTimeout } from "node:timers/promises";
import type { Failure } from "../../shared/errors.js";
import type {
    CheckCounts,
    OwnPullRequest,
    PullRequestState,
    ReviewActivity,
} from "../../shared/git/github.js";
import type { Style } from "../../shared/text.js";
import { Concurrency } from "../../shared/concurrency.js";
import { settle } from "../../shared/errors.js";
import { GitHub } from "../../shared/git/github.js";
import { PromiseCache } from "../../shared/promise-cache.js";
import { Text } from "../../shared/text.js";

type PullRequestStatus =
    | "approved"
    | "awaiting review"
    | "changes requested"
    | "checks failing"
    | "commented"
    | "conflicts"
    | "draft"
    | "n/a"
    | "no reviewers"
    | "ready to merge";

type ReviewerState =
    | "approved"
    | "changes_requested"
    | "commented"
    | "requested";

type Reviewer = {
    login: string;
    state: ReviewerState;
};

type ReviewProgress = {
    activity: ReviewActivity[];
    canMerge: boolean;
    checks: CheckCounts;
    state: PullRequestState;
};

type Standing = {
    canMerge: boolean;
    checks: CheckCounts;
    pullRequest: OwnPullRequest;
    reviewers: Reviewer[];
    state: PullRequestState;
};

type ListedPullRequest = {
    checks: CheckCounts | null;
    pullRequest: OwnPullRequest;
    reason: null | string;
    reviewers: Reviewer[];
    status: PullRequestStatus;
    waitingSince: Date;
};

type LabelOptions = {
    now?: Date;
    style(style: Style, text: string): string;
    width: number;
};

const STATUS_ORDER: PullRequestStatus[] = [
    "ready to merge",
    "changes requested",
    "checks failing",
    "conflicts",
    "commented",
    "approved",
    "awaiting review",
    "no reviewers",
    "draft",
    "n/a",
];

const MERGEABLE_STATES = new Set(["clean", "has_hooks", "unstable"]);

const REVIEWER_MARKS: Record<ReviewerState, string> = {
    approved: " ✓",
    changes_requested: " ✗",
    commented: " •",
    requested: "",
};

const STATUS_STYLES: Record<PullRequestStatus, Style> = {
    approved: "cyan",
    "awaiting review": "yellow",
    "changes requested": "red",
    "checks failing": "red",
    commented: "magenta",
    conflicts: "red",
    draft: "gray",
    "n/a": "gray",
    "no reviewers": "blue",
    "ready to merge": "green",
};

const SHORT_UNITS: Record<string, string> = {
    day: "d",
    hour: "h",
    minute: "m",
    month: "mo",
    second: "s",
    year: "y",
};

const COLUMN_GAP = "  ";

const MIN_TITLE_WIDTH = 30;

const MAX_REVIEWERS_WIDTH = 32;

const LOOKUP_CONCURRENCY = 8;

const MERGEABLE_RETRY_MS = 2000;

class PullRequests {
    static readonly COLUMNS = [
        "PR",
        "STATUS",
        "CHECKS",
        "WAITING",
        "REVIEWERS",
        "TITLE",
    ];

    static describeChecks(checks: CheckCounts | null): string {
        if (checks == null) {
            return "—";
        }
        const parts = compact([
            checks.failing > 0 ? `${checks.failing} failing` : null,
            checks.pending > 0 ? `${checks.pending} running` : null,
        ]);
        if (!isEmpty(parts)) {
            return parts.join(", ");
        }
        return checks.passing > 0 ? "passing" : "—";
    }

    static describeReviewers(reviewers: Reviewer[]): string {
        return reviewers
            .map(({ login, state }) => `${login}${REVIEWER_MARKS[state]}`)
            .join(", ");
    }

    static labels(
        pullRequests: ListedPullRequest[],
        options: LabelOptions
    ): string[] {
        const { now = new Date(), style, width } = options;
        const rows = pullRequests.map((listed) => ({
            checks: shortChecks(listed.checks),
            listed,
            ref: `${listed.pullRequest.repo.name}#${listed.pullRequest.number}`,
            reviewers: Text.truncate(
                PullRequests.describeReviewers(listed.reviewers),
                MAX_REVIEWERS_WIDTH
            ),
            title: listed.pullRequest.title,
            waiting: shortWaiting(listed, now),
        }));
        const refWidth = longest(rows.map((row) => row.ref));
        const statusWidth = longest(rows.map((row) => row.listed.status));
        const checksWidth = longest(rows.map((row) => row.checks));
        const waitingWidth = longest(rows.map((row) => row.waiting));
        const reviewersWidth = longest(rows.map((row) => row.reviewers));
        const remaining = Math.max(
            width -
                refWidth -
                statusWidth -
                checksWidth -
                waitingWidth -
                COLUMN_GAP.length * 4,
            0
        );
        const besideReviewers = remaining - reviewersWidth - COLUMN_GAP.length;
        const showReviewers =
            reviewersWidth > 0 && besideReviewers >= MIN_TITLE_WIDTH;
        const titleWidth = Math.min(
            longest(rows.map((row) => row.title)),
            showReviewers ? besideReviewers : remaining
        );
        return rows.map(({ checks, listed, ref, reviewers, title, waiting }) =>
            compact([
                ref.padEnd(refWidth),
                style(
                    STATUS_STYLES[listed.status],
                    listed.status.padEnd(statusWidth)
                ),
                style(checksStyle(listed.checks), checks.padEnd(checksWidth)),
                waiting.padStart(waitingWidth),
                Text.truncate(title, titleWidth).padEnd(titleWidth),
                showReviewers ? style("cyan", reviewers) : null,
            ])
                .join(COLUMN_GAP)
                .trimEnd()
        );
    }

    static async load(scmHost: string): Promise<ListedPullRequest[]> {
        const found = await GitHub.searchOwnPullRequests(scmHost);
        const pushAccess = new PromiseCache<boolean>();
        const progress = await Promise.all(
            Concurrency.map(found, LOOKUP_CONCURRENCY, (pullRequest) =>
                pullRequest.isDraft
                    ? Promise.resolve(null)
                    : settle(() => reviewProgress(pullRequest, pushAccess))
            )
        );
        await recheckUnknownMergeability(found, progress);
        return PullRequests.sort(
            found.map((pullRequest, index) =>
                PullRequests.summarize(pullRequest, progress[index]!)
            )
        );
    }

    static row(listed: ListedPullRequest, now = new Date()): string[] {
        const { pullRequest } = listed;
        return [
            `${pullRequest.repo.name}#${pullRequest.number}`,
            listed.status,
            PullRequests.describeChecks(listed.checks),
            PullRequests.waiting(listed, now),
            PullRequests.describeReviewers(listed.reviewers),
            pullRequest.title,
        ];
    }

    static sort(pullRequests: ListedPullRequest[]): ListedPullRequest[] {
        return orderBy(
            pullRequests,
            [
                (listed) => STATUS_ORDER.indexOf(listed.status),
                (listed) => listed.waitingSince.getTime(),
            ],
            ["asc", "asc"]
        );
    }

    static summarize(
        pullRequest: OwnPullRequest,
        progress: Failure | null | ReviewProgress
    ): ListedPullRequest {
        const createdAt = new Date(pullRequest.createdAt);
        if (progress == null) {
            return {
                checks: null,
                pullRequest,
                reason: null,
                reviewers: [],
                status: "draft",
                waitingSince: createdAt,
            };
        }
        if ("reason" in progress) {
            return {
                checks: null,
                pullRequest,
                reason: progress.reason,
                reviewers: [],
                status: "n/a",
                waitingSince: createdAt,
            };
        }

        const { activity, canMerge, checks, state } = progress;
        const events = orderBy(activity, (event) => event.at);
        const readyAt = maxBy(
            events.filter((event) => event.kind === "ready"),
            (event) => event.at
        )?.at;
        const startedAt = new Date(readyAt ?? pullRequest.createdAt);
        const reviewers = reviewersOf(pullRequest, state, events);
        const status = statusOf({
            canMerge,
            checks,
            pullRequest,
            reviewers,
            state,
        });
        return {
            checks,
            pullRequest,
            reason: null,
            reviewers,
            status,
            waitingSince:
                status === "awaiting review"
                    ? requestedSince(state, events, startedAt)
                    : reviewedSince(pullRequest, events, startedAt),
        };
    }

    static waiting(listed: ListedPullRequest, now = new Date()): string {
        return formatDistanceStrict(listed.waitingSince, now);
    }
}

function longest(cells: string[]): number {
    return max(cells.map((cell) => cell.length)) ?? 0;
}

function shortChecks(checks: CheckCounts | null): string {
    if (checks == null) {
        return "—";
    }
    const parts = compact([
        checks.failing > 0 ? `✗ ${checks.failing}` : null,
        checks.pending > 0 ? `● ${checks.pending}` : null,
    ]);
    if (!isEmpty(parts)) {
        return parts.join(" ");
    }
    return checks.passing > 0 ? "✓" : "—";
}

function checksStyle(checks: CheckCounts | null): Style {
    if (checks == null) {
        return "gray";
    }
    if (checks.failing > 0) {
        return "red";
    }
    if (checks.pending > 0) {
        return "yellow";
    }
    return checks.passing > 0 ? "green" : "gray";
}

function shortWaiting(listed: ListedPullRequest, now: Date): string {
    const [count, unit] = PullRequests.waiting(listed, now).split(" ");
    return `${count}${SHORT_UNITS[unit!.replace(/s$/, "")]}`;
}

async function reviewProgress(
    pullRequest: OwnPullRequest,
    pushAccess: PromiseCache<boolean>
): Promise<ReviewProgress> {
    const { number, repo } = pullRequest;
    const [state, activity, canMerge] = await Promise.all([
        GitHub.pullRequestState(repo, number),
        GitHub.reviewActivity(repo, number),
        pushAccess.get(`${repo.host}/${repo.owner}/${repo.name}`, () =>
            GitHub.canPush(repo)
        ),
    ]);
    const checks = await GitHub.commitChecks(repo, state.headSha);
    return { activity, canMerge, checks, state };
}

async function recheckUnknownMergeability(
    pullRequests: OwnPullRequest[],
    progress: Array<Failure | null | ReviewProgress>
): Promise<void> {
    const unknown = progress.flatMap((entry, index) =>
        entry != null &&
        !("reason" in entry) &&
        entry.state.mergeableState === "unknown"
            ? [index]
            : []
    );
    if (isEmpty(unknown)) {
        return;
    }
    await setTimeout(MERGEABLE_RETRY_MS);
    await Promise.all(
        Concurrency.map(unknown, LOOKUP_CONCURRENCY, async (index) => {
            const { number, repo } = pullRequests[index]!;
            const state = await settle(() =>
                GitHub.pullRequestState(repo, number)
            );
            const entry = progress[index] as ReviewProgress;
            if (!("reason" in state)) {
                entry.state = state;
            }
        })
    );
}

function reviewersOf(
    pullRequest: OwnPullRequest,
    state: PullRequestState,
    events: ReviewActivity[]
): Reviewer[] {
    const requested = new Set(state.requestedReviewers);
    const decisions = new Map<string, ReviewerState>();
    for (const event of events) {
        if (
            event.kind !== "reviewed" ||
            event.reviewer.isBot ||
            event.reviewer.login === pullRequest.author ||
            event.state === "dismissed" ||
            requested.has(event.reviewer.login)
        ) {
            continue;
        }
        const previous = decisions.get(event.reviewer.login);
        if (event.state !== "commented" || previous == null) {
            decisions.set(event.reviewer.login, event.state);
        }
    }
    return [
        ...state.requestedReviewers.map(
            (login): Reviewer => ({ login, state: "requested" })
        ),
        ...[...decisions].map(([login, decision]) => ({
            login,
            state: decision,
        })),
    ];
}

function statusOf(standing: Standing): PullRequestStatus {
    const { canMerge, checks, pullRequest, reviewers, state } = standing;
    const states = uniq(reviewers.map((reviewer) => reviewer.state));
    if (pullRequest.isDraft) {
        return "draft";
    }
    if (state.mergeableState === "dirty") {
        return "conflicts";
    }
    if (states.includes("changes_requested")) {
        return "changes requested";
    }
    if (checks.failing > 0) {
        return "checks failing";
    }
    if (
        canMerge &&
        MERGEABLE_STATES.has(state.mergeableState) &&
        checks.pending === 0
    ) {
        return "ready to merge";
    }
    if (states.includes("requested")) {
        return "awaiting review";
    }
    if (states.includes("approved")) {
        return "approved";
    }
    if (states.includes("commented")) {
        return "commented";
    }
    return "no reviewers";
}

function requestedSince(
    state: PullRequestState,
    events: ReviewActivity[],
    startedAt: Date
): Date {
    const lastRequested = new Map<string, string>();
    for (const event of events) {
        if (event.kind === "requested") {
            lastRequested.set(event.reviewer, event.at);
        }
    }
    const since = minBy(
        state.requestedReviewers.map((reviewer) => {
            const requestedAt = lastRequested.get(reviewer);
            return requestedAt == null ? startedAt : new Date(requestedAt);
        }),
        (date) => date.getTime()
    );
    return since ?? startedAt;
}

function reviewedSince(
    pullRequest: OwnPullRequest,
    events: ReviewActivity[],
    startedAt: Date
): Date {
    const lastReview = maxBy(
        events.filter(
            (event) =>
                event.kind === "reviewed" &&
                !event.reviewer.isBot &&
                event.reviewer.login !== pullRequest.author
        ),
        (event) => event.at
    );
    if (lastReview == null) {
        return startedAt;
    }
    const reviewedAt = new Date(lastReview.at);
    return reviewedAt > startedAt ? reviewedAt : startedAt;
}

export type { ListedPullRequest, PullRequestStatus, Reviewer };
export { PullRequests };
