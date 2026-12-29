import { describe, expect, it } from "vitest";
import type {
    CheckCounts,
    OwnPullRequest,
    PullRequestState,
    ReviewActivity,
} from "../../shared/git/github.js";
import { PullRequests } from "./pull-requests.js";

type ProgressOverrides = {
    activity?: ReviewActivity[];
    canMerge?: boolean;
    checks?: CheckCounts;
    pullRequest?: Partial<OwnPullRequest>;
    state?: Partial<PullRequestState>;
};

const PULL_REQUEST: OwnPullRequest = {
    author: "me",
    createdAt: "2026-12-01T00:00:00Z",
    isDraft: false,
    number: 7,
    repo: { host: "github.com", name: "widget", owner: "acme" },
    title: "Add widgets",
    updatedAt: "2026-12-10T00:00:00Z",
    url: "https://github.com/acme/widget/pull/7",
};

const PASSING: CheckCounts = { failing: 0, passing: 3, pending: 0 };

const BLOCKED: PullRequestState = {
    headSha: "abc",
    mergeableState: "blocked",
    requestedReviewers: [],
};

describe("PullRequests.summarize", () => {
    it("gives each pull request one status, by what's most worth acting on", () => {
        const testCases: Array<{
            expected: string;
            message: string;
            overrides: ProgressOverrides;
        }> = [
            {
                expected: "conflicts",
                message: "conflicts with its base",
                overrides: {
                    activity: [approved("alice")],
                    state: { mergeableState: "dirty" },
                },
            },
            {
                expected: "changes requested",
                message: "a reviewer requested changes",
                overrides: {
                    activity: [changesRequested("alice"), approved("bob")],
                },
            },
            {
                expected: "checks failing",
                message: "a check failed",
                overrides: {
                    checks: { failing: 1, passing: 2, pending: 0 },
                    state: { requestedReviewers: ["alice"] },
                },
            },
            {
                expected: "ready to merge",
                message: "GitHub allows merging and nothing's running",
                overrides: {
                    activity: [approved("alice")],
                    state: { mergeableState: "clean" },
                },
            },
            {
                expected: "approved",
                message: "approved while a check is still running",
                overrides: {
                    activity: [approved("alice")],
                    checks: { failing: 0, passing: 2, pending: 1 },
                    state: { mergeableState: "clean" },
                },
            },
            {
                expected: "no reviewers",
                message: "mergeable in a repo you can't push to",
                overrides: {
                    canMerge: false,
                    state: { mergeableState: "clean" },
                },
            },
            {
                expected: "awaiting review",
                message: "a reviewer is requested",
                overrides: {
                    activity: [approved("alice")],
                    state: { requestedReviewers: ["@security"] },
                },
            },
            {
                expected: "commented",
                message: "only reviewed with comments",
                overrides: { activity: [commented("alice")] },
            },
            {
                expected: "no reviewers",
                message: "only reviewed by bots and its author",
                overrides: {
                    activity: [
                        review(
                            "autoapprove[bot]",
                            "approved",
                            "2026-12-05",
                            true
                        ),
                        commented("me"),
                    ],
                },
            },
        ];

        for (const { expected, message, overrides } of testCases) {
            const result = summarize(overrides).status;

            expect(result, message).toBe(expected);
        }
    });

    it("counts a reviewer's approval over their later comments", () => {
        const listed = summarize({
            activity: [approved("alice"), commented("alice", "2026-12-06")],
        });

        expect(listed.status).toBe("approved");
        expect(listed.reviewers).toEqual([
            { login: "alice", state: "approved" },
        ]);
    });

    it("ignores dismissed reviews", () => {
        const result = summarize({
            activity: [review("alice", "dismissed", "2026-12-05")],
        }).status;

        expect(result).toBe("no reviewers");
    });

    it("shows a reviewer who was asked again as requested, not by their old review", () => {
        const result = summarize({
            activity: [changesRequested("alice")],
            state: { requestedReviewers: ["alice"] },
        });

        expect(result.status).toBe("awaiting review");
        expect(result.reviewers).toEqual([
            { login: "alice", state: "requested" },
        ]);
    });

    it("waits since the oldest open review request", () => {
        const result = summarize({
            activity: [
                requested("alice", "2026-12-02"),
                requested("@security", "2026-12-04"),
                requested("alice", "2026-12-06"),
            ],
            state: { requestedReviewers: ["alice", "@security"] },
        }).waitingSince;

        expect(result).toEqual(new Date("2026-12-04T00:00:00Z"));
    });

    it("waits since the last review when none is requested", () => {
        const result = summarize({
            activity: [
                approved("alice", "2026-12-03"),
                changesRequested("bob", "2026-12-08"),
            ],
        }).waitingSince;

        expect(result).toEqual(new Date("2026-12-08T00:00:00Z"));
    });

    it("waits since it was marked ready when nobody has reviewed it", () => {
        const result = summarize({
            activity: [{ at: "2026-12-05T00:00:00Z", kind: "ready" }],
        }).waitingSince;

        expect(result).toEqual(new Date("2026-12-05T00:00:00Z"));
    });

    it("lists a draft without looking it up", () => {
        const result = PullRequests.summarize(
            { ...PULL_REQUEST, isDraft: true },
            null
        );

        expect(result).toEqual({
            checks: null,
            pullRequest: { ...PULL_REQUEST, isDraft: true },
            reason: null,
            reviewers: [],
            status: "draft",
            waitingSince: new Date(PULL_REQUEST.createdAt),
        });
    });

    it("keeps why one couldn't be looked up", () => {
        const result = PullRequests.summarize(PULL_REQUEST, {
            reason: "HTTP 403",
            status: "error",
        });

        expect(result.status).toBe("n/a");
        expect(result.reason).toBe("HTTP 403");
    });
});

describe("PullRequests.sort", () => {
    it("puts the most actionable first, then the longest waiting", () => {
        const awaitingNewer = summarize({
            activity: [requested("alice", "2026-12-08")],
            pullRequest: { number: 1 },
            state: { requestedReviewers: ["alice"] },
        });
        const awaitingOlder = summarize({
            activity: [requested("alice", "2026-12-02")],
            pullRequest: { number: 2 },
            state: { requestedReviewers: ["alice"] },
        });
        const ready = summarize({
            pullRequest: { number: 3 },
            state: { mergeableState: "clean" },
        });

        const result = PullRequests.sort([awaitingNewer, awaitingOlder, ready]);

        expect(result.map((listed) => listed.pullRequest.number)).toEqual([
            3, 2, 1,
        ]);
    });
});

describe("PullRequests.describeChecks", () => {
    it("says what's failing and running, or passing when nothing is", () => {
        const testCases: Array<{
            checks: CheckCounts | null;
            expected: string;
        }> = [
            { checks: null, expected: "—" },
            { checks: { failing: 0, passing: 0, pending: 0 }, expected: "—" },
            { checks: PASSING, expected: "passing" },
            {
                checks: { failing: 2, passing: 1, pending: 1 },
                expected: "2 failing, 1 running",
            },
            {
                checks: { failing: 0, passing: 1, pending: 3 },
                expected: "3 running",
            },
        ];

        for (const { checks, expected } of testCases) {
            const result = PullRequests.describeChecks(checks);

            expect(result, JSON.stringify(checks)).toBe(expected);
        }
    });
});

describe("PullRequests.row", () => {
    it("shows the repo and number, status, checks, wait, reviewers and title", () => {
        const listed = summarize({
            activity: [
                requested("@security", "2026-12-07"),
                approved("bob", "2026-12-06"),
                changesRequested("carol", "2026-12-06"),
                commented("dan", "2026-12-06"),
            ],
            state: { requestedReviewers: ["@security"] },
        });

        const result = PullRequests.row(
            listed,
            new Date("2026-12-10T00:00:00Z")
        );

        expect(result).toEqual([
            "widget#7",
            "changes requested",
            "passing",
            "4 days",
            "@security, bob ✓, carol ✗, dan •",
            "Add widgets",
        ]);
    });
});

describe("PullRequests.labels", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    const style = (_: unknown, text: string) => text;
    const listed = [
        summarize({
            activity: [approved("bob", "2026-12-06")],
            state: { mergeableState: "clean" },
        }),
        summarize({
            activity: [requested("@security", "2026-12-09")],
            checks: { failing: 0, passing: 1, pending: 2 },
            pullRequest: {
                number: 12,
                title: "Move the widget settings page to the design system",
            },
            state: { requestedReviewers: ["@security"] },
        }),
    ];

    it("lines up the columns, cutting titles short to fit", () => {
        const result = PullRequests.labels(listed, { now, style, width: 90 });

        expect(result).toEqual([
            "widget#7   ready to merge   ✓    4d  Add widgets                                 bob ✓",
            "widget#12  awaiting review  ● 2  1d  Move the widget settings page to the desi…  @security",
        ]);
    });

    it("leaves out reviewers when there's no room for them", () => {
        const result = PullRequests.labels(listed, { now, style, width: 70 });

        expect(result).toEqual([
            "widget#7   ready to merge   ✓    4d  Add widgets",
            "widget#12  awaiting review  ● 2  1d  Move the widget settings page to…",
        ]);
    });
});

function summarize(overrides: ProgressOverrides) {
    return PullRequests.summarize(
        { ...PULL_REQUEST, ...overrides.pullRequest },
        {
            activity: overrides.activity ?? [],
            canMerge: overrides.canMerge ?? true,
            checks: overrides.checks ?? PASSING,
            state: { ...BLOCKED, ...overrides.state },
        }
    );
}

function requested(reviewer: string, day: string): ReviewActivity {
    return { at: `${day}T00:00:00Z`, kind: "requested", reviewer };
}

function review(
    login: string,
    state: "approved" | "changes_requested" | "commented" | "dismissed",
    day: string,
    isBot = false
): ReviewActivity {
    return {
        at: `${day}T00:00:00Z`,
        kind: "reviewed",
        reviewer: { isBot, login },
        state,
    };
}

function approved(login: string, day = "2026-12-05") {
    return review(login, "approved", day);
}

function changesRequested(login: string, day = "2026-12-05") {
    return review(login, "changes_requested", day);
}

function commented(login: string, day = "2026-12-05") {
    return review(login, "commented", day);
}
