import { describe, expect, it } from "vitest";
import type { PullRequestSummary } from "../../shared/git/github.js";
import type { PullRequestSource } from "./pull-requests.js";
import { PullRequests } from "./pull-requests.js";

const SINCE = new Date("2024-06-01T00:00:00Z");
const NOW = new Date("2024-06-03T00:00:00Z");

describe("PullRequests.updatedSince", () => {
    it("searches everything updated since in one query when it fits", async () => {
        const source = fakeSource({
            ">=2024-06-01T00:00:00Z": [pullRequest("widget", 1)],
        });

        const result = await PullRequests.updatedSince(SINCE, {
            ignore: [],
            now: NOW,
            source,
        });

        expect(result).toEqual({
            incomplete: false,
            pullRequests: [pullRequest("widget", 1)],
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
            ignore: [],
            now: NOW,
            source,
        });

        expect(result).toEqual({
            incomplete: false,
            pullRequests: [
                pullRequest("widget", 1),
                pullRequest("widget", 2),
                pullRequest("gadget", 3),
            ],
        });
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
            ignore: [],
            now: NOW,
            source,
        });

        expect(result.incomplete).toBe(true);
    });

    it("doesn't search a range with nothing in it", async () => {
        const source = fakeSource({ ">=2024-06-01T00:00:00Z": [] });

        await PullRequests.updatedSince(SINCE, {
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
            ignore: ["*demo*"],
            now: NOW,
            source,
        });

        expect(result.pullRequests).toEqual([pullRequest("widget", 1)]);
    });
});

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

function pullRequest(repo: string, number: number): PullRequestSummary {
    return {
        author: { isBot: false, login: "ada" },
        createdAt: "2024-06-01T12:00:00Z",
        number,
        repo,
        updatedAt: "2024-06-02T12:00:00Z",
        url: `https://github.com/acme/${repo}/pull/${number}`,
    };
}
