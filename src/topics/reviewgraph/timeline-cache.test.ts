import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
    PullRequestSummary,
    ReviewEvent,
} from "../../shared/git/github.js";
import { TimelineCache } from "./timeline-cache.js";

const EVENTS: ReviewEvent[] = [
    {
        at: "2024-06-02T12:00:00Z",
        kind: "reviewed",
        reviewer: { isBot: false, login: "grace" },
    },
];

describe("TimelineCache", () => {
    let cacheDir: string;
    let file: string;

    beforeEach(async () => {
        cacheDir = await mkdtemp(path.join(tmpdir(), "swiss-reviewgraph-"));
        file = path.join(cacheDir, "reviewgraph", "github.com", "acme.json");
    });

    afterEach(async () => {
        await rm(cacheDir, { force: true, recursive: true });
    });

    it("keeps a cache for each org on each host", () => {
        const result = TimelineCache.file(cacheDir, {
            name: "acme",
            scmHost: "github.example.com",
        });

        expect(result).toBe(
            path.join(
                cacheDir,
                "reviewgraph",
                "github.example.com",
                "acme.json"
            )
        );
    });

    it("reads a timeline it saved for a pull request that hasn't been updated since", async () => {
        const before = await TimelineCache.load(file);
        await before.events(pullRequest(1, "2024-06-03T12:00:00Z"), fetched());
        await before.save(new Date("2024-06-04T00:00:00Z"));
        const cache = await TimelineCache.load(file);
        const fetch = fetched();

        const events = await cache.events(
            pullRequest(1, "2024-06-03T12:00:00Z"),
            fetch
        );

        expect(events).toEqual(EVENTS);
        expect(fetch.calls).toBe(0);
        expect(cache.hits).toBe(1);
    });

    it("reads the timeline again once a pull request is updated", async () => {
        const before = await TimelineCache.load(file);
        await before.events(pullRequest(1, "2024-06-03T12:00:00Z"), fetched());
        await before.save(new Date("2024-06-04T00:00:00Z"));
        const cache = await TimelineCache.load(file);
        const fetch = fetched();

        await cache.events(pullRequest(1, "2024-06-04T12:00:00Z"), fetch);

        expect(fetch.calls).toBe(1);
        expect(cache.hits).toBe(0);
    });

    it("reads the timeline again for a pull request it forgot", async () => {
        const cache = await TimelineCache.load(file);
        await cache.events(pullRequest(1, "2024-06-03T12:00:00Z"), fetched());
        cache.forget([pullRequest(1, "2024-06-03T12:00:00Z")]);
        const fetch = fetched();

        await cache.events(pullRequest(1, "2024-06-03T12:00:00Z"), fetch);

        expect(fetch.calls).toBe(1);
    });

    it("drops timelines for pull requests not updated in a year when saving", async () => {
        const before = await TimelineCache.load(file);
        await before.events(pullRequest(1, "2023-06-03T12:00:00Z"), fetched());
        await before.events(pullRequest(2, "2023-06-05T12:00:00Z"), fetched());
        await before.save(new Date("2024-06-04T00:00:00Z"));
        const cache = await TimelineCache.load(file);

        const result = [
            cache.get(pullRequest(1, "2023-06-03T12:00:00Z")),
            cache.get(pullRequest(2, "2023-06-05T12:00:00Z")),
        ];

        expect(result).toEqual([null, EVENTS]);
    });

    it("leaves no temporary file behind when saving", async () => {
        const cache = await TimelineCache.load(file);
        await cache.events(pullRequest(1, "2024-06-03T12:00:00Z"), fetched());

        await cache.save(new Date("2024-06-04T00:00:00Z"));

        expect(await readdir(path.dirname(file))).toEqual(["acme.json"]);
    });

    it("starts empty when there's no cache yet", async () => {
        const cache = await TimelineCache.load(file);

        const result = cache.get(pullRequest(1, "2024-06-03T12:00:00Z"));

        expect(result).toBeNull();
    });

    it("starts empty when the cache isn't one it can read", async () => {
        const testCases = [
            { contents: "{not json", name: "not JSON" },
            { contents: "[]", name: "not an object" },
            {
                contents: JSON.stringify({ timelines: {}, version: 0 }),
                name: "another version",
            },
            {
                contents: JSON.stringify({ timelines: [], version: 1 }),
                name: "timelines not an object",
            },
        ];
        await mkdir(path.dirname(file), { recursive: true });

        for (const testCase of testCases) {
            await writeFile(file, testCase.contents);

            const cache = await TimelineCache.load(file);

            expect(
                cache.get(pullRequest(1, "2024-06-03T12:00:00Z")),
                testCase.name
            ).toBeNull();
        }
    });
});

function fetched(): (() => Promise<ReviewEvent[]>) & { calls: number } {
    const fetch = async () => {
        fetch.calls++;
        return EVENTS;
    };
    fetch.calls = 0;
    return fetch;
}

function pullRequest(number: number, updatedAt: string): PullRequestSummary {
    return {
        author: { isBot: false, login: "ada" },
        createdAt: "2023-06-01T12:00:00Z",
        number,
        repo: "widget",
        updatedAt,
        url: `https://github.com/acme/widget/pull/${number}`,
    };
}
