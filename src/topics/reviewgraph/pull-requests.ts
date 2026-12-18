import { addMinutes, max, min, subHours } from "date-fns";
import { setTimeout } from "node:timers/promises";
import type { OrgConfig } from "../../shared/config/org-config.js";
import type { PullRequestSummary } from "../../shared/git/github.js";
import { OrgConfigSection } from "../../shared/config/org-config.js";
import { GitHub } from "../../shared/git/github.js";

type PullRequestSource = {
    count(updated: string): Promise<number>;
    search(updated: string): Promise<PullRequestSummary[]>;
};

type UpdatedRange = {
    from: Date;
    to: Date | null;
};

type PullRequestList = {
    incomplete: boolean;
    pullRequests: PullRequestSummary[];
};

type CachedSearch = {
    from: string;
    pullRequests: PullRequestSummary[];
    to: string;
};

type UpdatedSince = {
    search: CachedSearch | null;
} & PullRequestList;

type UpdatedSinceOptions = {
    cached: CachedSearch | null;
    ignore: string[];
    now: Date;
    source: PullRequestSource;
};
type SearchOptions = { now: Date; source: PullRequestSource };

const SEARCH_LIMIT = 1000;

const MIN_SPLIT_MS = 60_000;

const MAX_ATTEMPTS = 3;

const SEARCH_OVERLAP_HOURS = 1;

class PullRequests {
    static retrying(
        source: PullRequestSource,
        wait: () => Promise<void>
    ): PullRequestSource {
        return {
            count: (updated) =>
                retryOnRateLimit(() => source.count(updated), wait),
            search: (updated) =>
                retryOnRateLimit(() => source.search(updated), wait),
        };
    }

    static source(
        config: OrgConfig,
        onWait: (until: Date) => void
    ): PullRequestSource {
        return PullRequests.retrying(
            {
                count: (updated) =>
                    GitHub.countOrgPullRequests(
                        config.name,
                        config.scmHost,
                        updated
                    ),
                search: (updated) =>
                    GitHub.searchOrgPullRequests(
                        config.name,
                        config.scmHost,
                        updated
                    ),
            },
            async () => {
                const limit = await GitHub.rateLimit(config.scmHost, "search");
                const until =
                    limit != null && limit.remaining === 0
                        ? limit.reset
                        : addMinutes(new Date(), 1);
                onWait(until);
                await setTimeout(
                    Math.max(until.getTime() - Date.now(), 0) + 1000
                );
            }
        );
    }

    static updatedQualifier(range: UpdatedRange): string {
        return range.to == null
            ? `>=${searchDate(range.from)}`
            : `${searchDate(range.from)}..${searchDate(range.to)}`;
    }

    static async updatedSince(
        since: Date,
        options: UpdatedSinceOptions
    ): Promise<UpdatedSince> {
        const cached =
            options.cached != null && since <= new Date(options.cached.to)
                ? options.cached
                : null;
        const ranges = rangesToSearch(since, cached);

        const latest = new Map<string, PullRequestSummary>();
        for (const pullRequest of cached?.pullRequests ?? []) {
            latest.set(pullRequest.url, pullRequest);
        }
        let incomplete = false;
        for (const range of ranges) {
            const list = await search(range, options);
            incomplete ||= list.incomplete;
            for (const pullRequest of list.pullRequests) {
                const known = latest.get(pullRequest.url);
                if (known == null || pullRequest.updatedAt >= known.updatedAt) {
                    latest.set(pullRequest.url, pullRequest);
                }
            }
        }

        const pullRequests = [...latest.values()];
        return {
            incomplete,
            pullRequests: pullRequests.filter(
                (pullRequest) =>
                    new Date(pullRequest.updatedAt) >= since &&
                    !OrgConfigSection.matches(pullRequest.repo, options.ignore)
            ),
            search: incomplete
                ? options.cached
                : {
                      from: (cached == null
                          ? since
                          : min([since, new Date(cached.from)])
                      ).toISOString(),
                      pullRequests,
                      to: options.now.toISOString(),
                  },
        };
    }
}

function rangesToSearch(
    since: Date,
    cached: CachedSearch | null
): UpdatedRange[] {
    if (cached == null) {
        return [{ from: since, to: null }];
    }
    const from = new Date(cached.from);
    const resumeFrom = max([
        since,
        subHours(new Date(cached.to), SEARCH_OVERLAP_HOURS),
    ]);
    return [
        ...(since < from ? [{ from: since, to: from }] : []),
        { from: resumeFrom, to: null },
    ];
}

async function search(
    range: UpdatedRange,
    options: SearchOptions
): Promise<PullRequestList> {
    const qualifier = PullRequests.updatedQualifier(range);
    const count = await options.source.count(qualifier);
    const end = range.to ?? options.now;
    if (
        count > SEARCH_LIMIT &&
        end.getTime() - range.from.getTime() >= MIN_SPLIT_MS
    ) {
        const middle = new Date((range.from.getTime() + end.getTime()) / 2);
        const earlier = await search({ from: range.from, to: middle }, options);
        const later = await search({ from: middle, to: range.to }, options);
        return {
            incomplete: earlier.incomplete || later.incomplete,
            pullRequests: [...earlier.pullRequests, ...later.pullRequests],
        };
    }
    return {
        incomplete: count > SEARCH_LIMIT,
        pullRequests: count === 0 ? [] : await options.source.search(qualifier),
    };
}

async function retryOnRateLimit<T>(
    call: () => Promise<T>,
    wait: () => Promise<void>
): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await call();
        } catch (error) {
            if (attempt >= MAX_ATTEMPTS || !GitHub.isRateLimited(error)) {
                throw error;
            }
            await wait();
        }
    }
}

function searchDate(date: Date): string {
    return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export type { CachedSearch, PullRequestList, PullRequestSource, UpdatedRange };
export { PullRequests };
