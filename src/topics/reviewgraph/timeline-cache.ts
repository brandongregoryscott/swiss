import { subYears } from "date-fns";
import { isPlainObject, pickBy } from "lodash-es";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { OrgConfig } from "../../shared/config/org-config.js";
import type {
    PullRequestSummary,
    ReviewEvent,
} from "../../shared/git/github.js";

type CachedTimeline = {
    events: ReviewEvent[];
    updatedAt: string;
};

type CacheFile = {
    timelines: Record<string, CachedTimeline>;
    version: number;
};

const VERSION = 1;

class TimelineCache {
    readonly #file: string;
    readonly #timelines: Record<string, CachedTimeline>;
    #hits = 0;

    constructor(file: string, timelines: Record<string, CachedTimeline> = {}) {
        this.#file = file;
        this.#timelines = timelines;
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

    static async load(file: string): Promise<TimelineCache> {
        let contents: string;
        try {
            contents = await readFile(file, "utf8");
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                return new TimelineCache(file);
            }
            throw error;
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(contents);
        } catch {
            return new TimelineCache(file);
        }
        return isPlainObject(parsed) &&
            (parsed as CacheFile).version === VERSION &&
            isPlainObject((parsed as CacheFile).timelines)
            ? new TimelineCache(file, (parsed as CacheFile).timelines)
            : new TimelineCache(file);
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

export type { CachedTimeline };
export { TimelineCache };
