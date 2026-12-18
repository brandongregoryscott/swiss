import { describe, expect, it } from "vitest";
import type { PullRequestSummary } from "../../shared/git/github.js";
import type { PullRequestSource } from "./pull-requests.js";
import { CommandError } from "../../shared/exec.js";
import { PullRequests } from "./pull-requests.js";

const SINCE = new Date("2024-06-01T00:00:00Z");
const NOW = new Date("2024-06-03T00:00:00Z");

describe("PullRequests.updatedSince", () => {
    it("searches everything updated since in one query when it fits", async () => {
        const source = fakeSource({
            ">=2024-06-01T00:00:00Z": [pullRequest("widget", 1)],
        });

        const result = await PullRequests.updatedSince(SINCE, {
            cached: null,
            ignore: [],
            now: NOW,
            source,
        });

        expect(result).toEqual({
            incomplete: false,
            pullRequests: [pullRequest("widget", 1)],
            search: {
                from: "2024-06-01T00:00:00.000Z",
                pullRequests: [pullRequest("widget", 1)],
                to: "2024-06-03T00:00:00.000Z",
            },
        });
        expect(source.searched).toEqual([">=2024-06-01T00:00:00Z"]);
    });

    it("splits a range with more than search returns into halves", async () => {
        const source = fakeSource(
            {
                ">=2024-06-01T00:00:00Z": [],
                ">=2024-06-02T00:00:00Z": [
                    pullRequest("widget", 2),
                    pullRequest("gadget", 3),
                ],
                "2024-06-01T00:00:00Z..2024-06-02T00:00:00Z": [
                    pullRequest("widget", 1),
                    pullRequest("widget", 2),
                ],
            },
            { ">=2024-06-01T00:00:00Z": 1500 }
        );

        const result = await PullRequests.updatedSince(SINCE, {
            cached: null,
            ignore: [],
            now: NOW,
            source,
        });

        expect(result.pullRequests).toEqual([
            pullRequest("widget", 1),
            pullRequest("widget", 2),
            pullRequest("gadget", 3),
        ]);
        expect(source.searched).toEqual([
            "2024-06-01T00:00:00Z..2024-06-02T00:00:00Z",
            ">=2024-06-02T00:00:00Z",
        ]);
    });

    it("says it's incomplete when a range too short to split has too many", async () => {
        const since = new Date("2024-06-02T23:59:30Z");
        const source = fakeSource(
            { ">=2024-06-02T23:59:30Z": [pullRequest("widget", 1)] },
            { ">=2024-06-02T23:59:30Z": 1500 }
        );

        const result = await PullRequests.updatedSince(since, {
            cached: null,
            ignore: [],
            now: NOW,
            source,
        });

        expect(result.incomplete).toBe(true);
    });

    it("doesn't search a range with nothing in it", async () => {
        const source = fakeSource({ ">=2024-06-01T00:00:00Z": [] });

        await PullRequests.updatedSince(SINCE, {
            cached: null,
            ignore: [],
            now: NOW,
            source,
        });

        expect(source.searched).toEqual([]);
    });

    it("leaves out repos the ignore list matches", async () => {
        const source = fakeSource({
            ">=2024-06-01T00:00:00Z": [
                pullRequest("widget", 1),
                pullRequest("Demo-Site", 2),
            ],
        });

        const result = await PullRequests.updatedSince(SINCE, {
            cached: null,
            ignore: ["*demo*"],
            now: NOW,
            source,
        });

        expect(result.pullRequests).toEqual([pullRequest("widget", 1)]);
    });

    it("only searches since the cached search, less an hour, and keeps the newest of each", async () => {
        const cached = {
            from: "2024-06-01T00:00:00.000Z",
            pullRequests: [
                pullRequest("widget", 1, "2024-06-01T12:00:00Z"),
                pullRequest("widget", 2, "2024-06-02T12:00:00Z"),
            ],
            to: "2024-06-02T18:00:00.000Z",
        };
        const source = fakeSource({
            ">=2024-06-02T17:00:00Z": [
                pullRequest("widget", 2, "2024-06-02T20:00:00Z"),
                pullRequest("widget", 3, "2024-06-02T21:00:00Z"),
            ],
        });

        const result = await PullRequests.updatedSince(SINCE, {
            cached,
            ignore: [],
            now: NOW,
            source,
        });

        expect(source.searched).toEqual([">=2024-06-02T17:00:00Z"]);
        expect(result.pullRequests).toEqual([
            pullRequest("widget", 1, "2024-06-01T12:00:00Z"),
            pullRequest("widget", 2, "2024-06-02T20:00:00Z"),
            pullRequest("widget", 3, "2024-06-02T21:00:00Z"),
        ]);
        expect(result.search).toEqual({
            from: "2024-06-01T00:00:00.000Z",
            pullRequests: result.pullRequests,
            to: "2024-06-03T00:00:00.000Z",
        });
    });

    it("leaves out cached pull requests last updated before since", async () => {
        const cached = {
            from: "2024-05-01T00:00:00.000Z",
            pullRequests: [
                pullRequest("widget", 1, "2024-05-15T12:00:00Z"),
                pullRequest("widget", 2, "2024-06-02T12:00:00Z"),
            ],
            to: "2024-06-02T18:00:00.000Z",
        };
        const source = fakeSource({ ">=2024-06-02T17:00:00Z": [] });

        const result = await PullRequests.updatedSince(SINCE, {
            cached,
            ignore: [],
            now: NOW,
            source,
        });

        expect(result.pullRequests).toEqual([
            pullRequest("widget", 2, "2024-06-02T12:00:00Z"),
        ]);
        expect(result.search?.from).toBe("2024-05-01T00:00:00.000Z");
        expect(result.search?.pullRequests).toHaveLength(2);
    });

    it("also searches back from the cached search when looking further back", async () => {
        const cached = {
            from: "2024-06-02T00:00:00.000Z",
            pullRequests: [pullRequest("widget", 2, "2024-06-02T12:00:00Z")],
            to: "2024-06-02T18:00:00.000Z",
        };
        const source = fakeSource({
            ">=2024-06-02T17:00:00Z": [
                pullRequest("widget", 3, "2024-06-02T20:00:00Z"),
            ],
            "2024-06-01T00:00:00Z..2024-06-02T00:00:00Z": [
                pullRequest("widget", 1, "2024-06-01T12:00:00Z"),
            ],
        });

        const result = await PullRequests.updatedSince(SINCE, {
            cached,
            ignore: [],
            now: NOW,
            source,
        });

        expect(source.searched).toEqual([
            "2024-06-01T00:00:00Z..2024-06-02T00:00:00Z",
            ">=2024-06-02T17:00:00Z",
        ]);
        expect(result.search?.from).toBe("2024-06-01T00:00:00.000Z");
    });

    it("searches everything when the cached search ended before since", async () => {
        const cached = {
            from: "2024-05-01T00:00:00.000Z",
            pullRequests: [pullRequest("widget", 1, "2024-05-15T12:00:00Z")],
            to: "2024-05-20T00:00:00.000Z",
        };
        const source = fakeSource({
            ">=2024-06-01T00:00:00Z": [pullRequest("widget", 2)],
        });

        const result = await PullRequests.updatedSince(SINCE, {
            cached,
            ignore: [],
            now: NOW,
            source,
        });

        expect(source.searched).toEqual([">=2024-06-01T00:00:00Z"]);
        expect(result.search).toEqual({
            from: "2024-06-01T00:00:00.000Z",
            pullRequests: [pullRequest("widget", 2)],
            to: "2024-06-03T00:00:00.000Z",
        });
    });

    it("keeps the cached search when this one is incomplete", async () => {
        const since = new Date("2024-06-02T23:59:30Z");
        const cached = {
            from: "2024-06-02T23:59:00.000Z",
            pullRequests: [],
            to: "2024-06-02T23:59:10.000Z",
        };
        const source = fakeSource(
            { ">=2024-06-02T23:59:30Z": [pullRequest("widget", 1)] },
            { ">=2024-06-02T23:59:30Z": 1500 }
        );

        const result = await PullRequests.updatedSince(since, {
            cached,
            ignore: [],
            now: NOW,
            source,
        });

        expect(result.search).toBe(cached);
    });
});

describe("PullRequests.retrying", () => {
    it("waits and tries again when rate limited", async () => {
        let calls = 0;
        let waits = 0;
        const source = PullRequests.retrying(
            {
                count: async () => {
                    calls++;
                    if (calls === 1) {
                        throw rateLimited();
                    }
                    return 7;
                },
                search: async () => [],
            },
            async () => {
                waits++;
            }
        );

        const result = await source.count(">=2024-06-01T00:00:00Z");

        expect(result).toBe(7);
        expect(waits).toBe(1);
    });

    it("gives up after three tries", async () => {
        let calls = 0;
        const source = PullRequests.retrying(
            {
                count: async () => {
                    calls++;
                    throw rateLimited();
                },
                search: async () => [],
            },
            async () => {}
        );

        await expect(source.count(">=2024-06-01T00:00:00Z")).rejects.toThrow(
            CommandError
        );
        expect(calls).toBe(3);
    });

    it("doesn't wait on other failures", async () => {
        let waits = 0;
        const source = PullRequests.retrying(
            {
                count: async () => 0,
                search: async () => {
                    throw new CommandError("gh: Not Found (HTTP 404)");
                },
            },
            async () => {
                waits++;
            }
        );

        await expect(source.search(">=2024-06-01T00:00:00Z")).rejects.toThrow(
            CommandError
        );
        expect(waits).toBe(0);
    });
});

function rateLimited(): CommandError {
    return new CommandError("gh: API rate limit exceeded (HTTP 403)");
}

function fakeSource(
    results: Record<string, PullRequestSummary[]>,
    counts: Record<string, number> = {}
): { searched: string[] } & PullRequestSource {
    const searched: string[] = [];
    return {
        count: async (updated) => counts[updated] ?? results[updated]!.length,
        search: async (updated) => {
            searched.push(updated);
            return results[updated]!;
        },
        searched,
    };
}

function pullRequest(
    repo: string,
    number: number,
    updatedAt = "2024-06-02T12:00:00Z"
): PullRequestSummary {
    return {
        author: { isBot: false, login: "ada" },
        createdAt: "2024-06-01T12:00:00Z",
        number,
        repo,
        updatedAt,
        url: `https://github.com/acme/${repo}/pull/${number}`,
    };
}
