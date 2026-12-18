import { describe, expect, it } from "vitest";
import type { GitHubUser, ReviewEvent } from "../../shared/git/github.js";
import type { ReviewedPullRequest } from "./review-graph.js";
import { DateInputError } from "../../shared/dates/dates.js";
import { ReviewGraph } from "./review-graph.js";

const SINCE = new Date("2024-06-01T00:00:00Z");

describe("ReviewGraph.build", () => {
    it("counts each reviewer once per pull request, and each pair", () => {
        const pullRequests = [
            pullRequest("ada", [
                reviewed("grace", "2024-06-02"),
                reviewed("grace", "2024-06-03"),
                reviewed("linus", "2024-06-03"),
            ]),
            pullRequest("ada", [reviewed("grace", "2024-06-04")]),
            pullRequest("linus", [reviewed("ada", "2024-06-05")]),
        ];

        const result = ReviewGraph.build(pullRequests, {
            bots: false,
            since: SINCE,
        });

        expect(result.pairs).toEqual([
            { author: "ada", pullRequests: 2, reviewer: "grace" },
            { author: "linus", pullRequests: 1, reviewer: "ada" },
            { author: "ada", pullRequests: 1, reviewer: "linus" },
        ]);
        expect(result.people).toEqual([
            stats("grace", { reviewed: 2 }),
            stats("ada", { authored: 2, received: 3, reviewed: 1 }),
            stats("linus", { authored: 1, received: 1, reviewed: 1 }),
        ]);
    });

    it("counts each person asked to review once per pull request", () => {
        const pullRequests = [
            pullRequest("ada", [
                requested("grace", "2024-06-02"),
                requested("grace", "2024-06-05"),
                requested("linus", "2024-06-02"),
            ]),
            pullRequest("linus", [requested("grace", "2024-06-03")]),
        ];

        const result = ReviewGraph.build(pullRequests, {
            bots: false,
            since: SINCE,
        });

        expect(result.people).toEqual([
            stats("grace", { requested: 2 }),
            stats("linus", { authored: 1, requested: 1 }),
            stats("ada", { authored: 1 }),
        ]);
    });

    it("leaves out reviews, requests and pull requests from before the window", () => {
        const pullRequests = [
            pullRequest(
                "ada",
                [
                    requested("grace", "2024-05-30"),
                    reviewed("grace", "2024-05-31"),
                    reviewed("linus", "2024-06-02"),
                ],
                "2024-05-20"
            ),
        ];

        const result = ReviewGraph.build(pullRequests, {
            bots: false,
            since: SINCE,
        });

        expect(result.people).toEqual([
            stats("linus", { reviewed: 1 }),
            stats("ada", { received: 1 }),
        ]);
    });

    it("doesn't count authors replying on their own pull requests", () => {
        const pullRequests = [
            pullRequest("ada", [reviewed("ada", "2024-06-02")]),
        ];

        const result = ReviewGraph.build(pullRequests, {
            bots: false,
            since: SINCE,
        });

        expect(result).toEqual({
            pairs: [],
            people: [stats("ada", { authored: 1 })],
        });
    });

    it("leaves out reviews and requests by bots", () => {
        const pullRequests = [
            pullRequest("ada", [
                requested("copilot", "2024-06-02", true),
                reviewed("copilot", "2024-06-02", true),
            ]),
        ];

        const result = ReviewGraph.build(pullRequests, {
            bots: false,
            since: SINCE,
        });

        expect(result).toEqual({
            pairs: [],
            people: [stats("ada", { authored: 1 })],
        });
    });

    it("counts reviews and requests by bots with bots on", () => {
        const pullRequests = [
            pullRequest("ada", [
                requested("copilot", "2024-06-02", true),
                reviewed("copilot", "2024-06-02", true),
            ]),
        ];

        const result = ReviewGraph.build(pullRequests, {
            bots: true,
            since: SINCE,
        });

        expect(result).toEqual({
            pairs: [{ author: "ada", pullRequests: 1, reviewer: "copilot" }],
            people: [
                stats("copilot", { requested: 1, reviewed: 1 }),
                stats("ada", { authored: 1, received: 1 }),
            ],
        });
    });

    it("still counts pull requests bots open", () => {
        const pullRequests = [
            pullRequest("dependabot[bot]", [reviewed("ada", "2024-06-02")]),
        ];

        const result = ReviewGraph.build(pullRequests, {
            bots: false,
            since: SINCE,
        });

        expect(result.people).toEqual([
            stats("ada", { reviewed: 1 }),
            stats("dependabot[bot]", { authored: 1, received: 1 }),
        ]);
    });
});

describe("ReviewGraph.since", () => {
    it("reaches back the duration from now", () => {
        const now = new Date("2024-03-31T12:00:00Z");

        const result = ReviewGraph.since("1mo", now, "UTC");

        expect(result).toEqual(new Date("2024-02-29T12:00:00Z"));
    });

    it("reaches back even when the duration starts with -", () => {
        const now = new Date("2024-03-31T12:00:00Z");

        const result = ReviewGraph.since("-2w", now, "UTC");

        expect(result).toEqual(new Date("2024-03-17T12:00:00Z"));
    });

    it("refuses a duration that doesn't reach back", () => {
        const now = new Date("2024-03-31T12:00:00Z");

        expect(() => ReviewGraph.since("0d", now, "UTC")).toThrow(
            DateInputError
        );
    });

    it("refuses something that isn't a duration", () => {
        const now = new Date("2024-03-31T12:00:00Z");

        expect(() => ReviewGraph.since("last month", now, "UTC")).toThrow(
            DateInputError
        );
    });
});

let nextNumber = 1;

function pullRequest(
    author: string,
    events: ReviewEvent[],
    createdAt = "2024-06-01T12:00:00Z"
): ReviewedPullRequest {
    const number = nextNumber++;
    return {
        events,
        pullRequest: {
            author: user(author, author.endsWith("[bot]")),
            createdAt,
            number,
            repo: "widget",
            updatedAt: "2024-06-05T12:00:00Z",
            url: `https://github.com/acme/widget/pull/${number}`,
        },
    };
}

function reviewed(login: string, at: string, isBot = false): ReviewEvent {
    return {
        at: `${at}T12:00:00Z`,
        kind: "reviewed",
        reviewer: user(login, isBot),
    };
}

function requested(login: string, at: string, isBot = false): ReviewEvent {
    return {
        at: `${at}T12:00:00Z`,
        kind: "requested",
        reviewer: user(login, isBot),
    };
}

function user(login: string, isBot: boolean): GitHubUser {
    return { isBot, login };
}

function stats(
    login: string,
    counts: Partial<{
        authored: number;
        received: number;
        requested: number;
        reviewed: number;
    }>
) {
    return {
        authored: 0,
        login,
        received: 0,
        requested: 0,
        reviewed: 0,
        ...counts,
    };
}
