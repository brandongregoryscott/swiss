import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ListedPullRequest } from "./pull-requests.js";
import { PullRequestCache } from "./cache.js";

const LISTED: ListedPullRequest = {
    checks: { failing: 0, passing: 3, pending: 0 },
    pullRequest: {
        author: "me",
        createdAt: "2026-12-01T00:00:00Z",
        isDraft: false,
        number: 7,
        repo: { host: "github.com", name: "widget", owner: "acme" },
        title: "Add widgets",
        updatedAt: "2026-12-10T00:00:00Z",
        url: "https://github.com/acme/widget/pull/7",
    },
    reason: null,
    reviewers: [{ login: "alice", state: "approved" }],
    status: "approved",
    waitingSince: new Date("2026-12-05T00:00:00Z"),
};

const SAVED_AT = new Date("2026-12-10T12:00:00Z");

describe("PullRequestCache", () => {
    let cacheDir: string;
    let cache: PullRequestCache;

    beforeEach(async () => {
        cacheDir = await mkdtemp(path.join(tmpdir(), "swiss-pr-"));
        cache = new PullRequestCache(cacheDir, "github.com");
    });

    afterEach(async () => {
        await rm(cacheDir, { force: true, recursive: true });
    });

    it("has nothing before the first save", async () => {
        const result = await cache.load(SAVED_AT);

        expect(result).toBeNull();
    });

    it("gives back what it saved within two minutes", async () => {
        await cache.save([LISTED], SAVED_AT);

        const result = await cache.load(new Date("2026-12-10T12:01:59Z"));

        expect(result).toEqual({ at: SAVED_AT, pullRequests: [LISTED] });
    });

    it("expires after two minutes", async () => {
        await cache.save([LISTED], SAVED_AT);

        const result = await cache.load(new Date("2026-12-10T12:02:00Z"));

        expect(result).toBeNull();
    });

    it("doesn't save a list with a pull request that couldn't be looked up", async () => {
        await cache.save([{ ...LISTED, reason: "HTTP 502" }], SAVED_AT);

        const result = await cache.load(SAVED_AT);

        expect(result).toBeNull();
    });

    it("ignores a file it can't parse", async () => {
        await mkdir(path.join(cacheDir, "pr"));
        await writeFile(path.join(cacheDir, "pr", "github.com.json"), "{");

        const result = await cache.load(SAVED_AT);

        expect(result).toBeNull();
    });
});
