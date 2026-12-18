import { subYears } from "date-fns";
import { isPlainObject, isString, pickBy } from "lodash-es";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { OrgConfig } from "../../shared/config/org-config.js";
import type {
    PullRequestSummary,
    ReviewEvent,
} from "../../shared/git/github.js";
import type { CachedSearch } from "./pull-requests.js";

type CachedTimeline = {
    events: ReviewEvent[];
    updatedAt: string;
};

type CacheFile = {
    search?: CachedSearch | null;
    timelines: Record<string, CachedTimeline>;
    version: number;
};

const VERSION = 1;

class ReviewCache {
    readonly #file: string;
    readonly #timelines: Record<string, CachedTimeline>;
    search: CachedSearch | null;
    #hits = 0;

    constructor(
        file: string,
        timelines: Record<string, CachedTimeline> = {},
        search: CachedSearch | null = null
    ) {
        this.#file = file;
        this.#timelines = timelines;
        this.search = search;
    }

    static file(
        cacheDir: string,
        config: Pick<OrgConfig, "name" | "scmHost">
    ): string {
        return path.join(
            cacheDir,
            "reviewgraph",
            config.scmHost,
            `${config.name}.json`
        );
    }

    static async load(file: string): Promise<ReviewCache> {
        let contents: string;
        try {
            contents = await readFile(file, "utf8");
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                return new ReviewCache(file);
            }
            throw error;
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(contents);
        } catch {
            return new ReviewCache(file);
        }
        if (
            !isPlainObject(parsed) ||
            (parsed as CacheFile).version !== VERSION ||
            !isPlainObject((parsed as CacheFile).timelines)
        ) {
            return new ReviewCache(file);
        }
        const { search, timelines } = parsed as CacheFile;
        return new ReviewCache(
            file,
            timelines,
            isCachedSearch(search) ? search : null
        );
    }

    get hits(): number {
        return this.#hits;
    }

    async events(
        pullRequest: PullRequestSummary,
        fetch: () => Promise<ReviewEvent[]>
    ): Promise<ReviewEvent[]> {
        const cached = this.get(pullRequest);
        if (cached != null) {
            this.#hits++;
            return cached;
        }
        const events = await fetch();
        this.#timelines[pullRequest.url] = {
            events,
            updatedAt: pullRequest.updatedAt,
        };
        return events;
    }

    forget(pullRequests: PullRequestSummary[]): void {
        for (const pullRequest of pullRequests) {
            delete this.#timelines[pullRequest.url];
        }
    }

    get(pullRequest: PullRequestSummary): null | ReviewEvent[] {
        const cached = this.#timelines[pullRequest.url];
        return cached?.updatedAt === pullRequest.updatedAt
            ? cached.events
            : null;
    }

    async save(now = new Date()): Promise<void> {
        const oldest = subYears(now, 1);
        const file: CacheFile = {
            search: this.search == null ? null : pruned(this.search, oldest),
            timelines: pickBy(
                this.#timelines,
                (timeline) => new Date(timeline.updatedAt) >= oldest
            ),
            version: VERSION,
        };
        await mkdir(path.dirname(this.#file), { recursive: true });
        const temporary = `${this.#file}.${process.pid}.tmp`;
        await writeFile(temporary, JSON.stringify(file));
        await rename(temporary, this.#file);
    }
}

function pruned(search: CachedSearch, oldest: Date): CachedSearch {
    return new Date(search.from) >= oldest
        ? search
        : {
              from: oldest.toISOString(),
              pullRequests: search.pullRequests.filter(
                  (pullRequest) => new Date(pullRequest.updatedAt) >= oldest
              ),
              to: search.to,
          };
}

function isCachedSearch(search: unknown): search is CachedSearch {
    return (
        isPlainObject(search) &&
        isString((search as CachedSearch).from) &&
        isString((search as CachedSearch).to) &&
        Array.isArray((search as CachedSearch).pullRequests)
    );
}

export type { CachedTimeline };
export { ReviewCache };
