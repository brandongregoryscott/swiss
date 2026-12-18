import { uniqBy } from "lodash-es";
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

type UpdatedSinceOptions = {
    ignore: string[];
    now: Date;
    source: PullRequestSource;
};
type SearchOptions = { now: Date; source: PullRequestSource };

const SEARCH_LIMIT = 1000;

const MIN_SPLIT_MS = 60_000;

class PullRequests {
    static source(config: OrgConfig): PullRequestSource {
        return {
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
        };
    }

    static updatedQualifier(range: UpdatedRange): string {
        return range.to == null
            ? `>=${searchDate(range.from)}`
            : `${searchDate(range.from)}..${searchDate(range.to)}`;
    }

    static async updatedSince(
        since: Date,
        options: UpdatedSinceOptions
    ): Promise<PullRequestList> {
        const list = await search({ from: since, to: null }, options);
        return {
            incomplete: list.incomplete,
            pullRequests: uniqBy(list.pullRequests, "url").filter(
                (pullRequest) =>
                    !OrgConfigSection.matches(pullRequest.repo, options.ignore)
            ),
        };
    }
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

function searchDate(date: Date): string {
    return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export type { PullRequestList, PullRequestSource, UpdatedRange };
export { PullRequests };
