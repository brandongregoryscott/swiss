import { isPlainObject } from "lodash-es";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ListedPullRequest } from "./pull-requests.js";
import { nullIfMissing } from "../../shared/errors.js";

type LookedUp = {
    at: Date;
    pullRequests: ListedPullRequest[];
};

type StoredPullRequest = {
    waitingSince: string;
} & Omit<ListedPullRequest, "waitingSince">;

type CacheFile = {
    at: string;
    pullRequests: StoredPullRequest[];
    version: number;
};

const MAX_AGE_MS = 2 * 60 * 1000;

const VERSION = 1;

class PullRequestCache {
    readonly #file: string;

    constructor(cacheDir: string, scmHost: string) {
        this.#file = path.join(cacheDir, "pr", `${scmHost}.json`);
    }

    async load(now = new Date()): Promise<LookedUp | null> {
        const contents = await readFile(this.#file, "utf8").catch(
            nullIfMissing
        );
        const stored = contents == null ? null : parse(contents);
        if (stored == null) {
            return null;
        }
        const at = new Date(stored.at);
        const age = now.getTime() - at.getTime();
        if (!(age >= 0 && age < MAX_AGE_MS)) {
            return null;
        }
        return {
            at,
            pullRequests: stored.pullRequests.map((listed) => ({
                ...listed,
                waitingSince: new Date(listed.waitingSince),
            })),
        };
    }

    async save(
        pullRequests: ListedPullRequest[],
        now = new Date()
    ): Promise<void> {
        if (pullRequests.some((listed) => listed.reason != null)) {
            return;
        }
        await mkdir(path.dirname(this.#file), { recursive: true });
        const temporary = `${this.#file}.${process.pid}.tmp`;
        await writeFile(
            temporary,
            JSON.stringify({ at: now, pullRequests, version: VERSION }),
            { mode: 0o600 }
        );
        await rename(temporary, this.#file);
    }
}

function parse(contents: string): CacheFile | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(contents);
    } catch {
        return null;
    }
    return isPlainObject(parsed) &&
        (parsed as CacheFile).version === VERSION &&
        Array.isArray((parsed as CacheFile).pullRequests)
        ? (parsed as CacheFile)
        : null;
}

export { PullRequestCache };
