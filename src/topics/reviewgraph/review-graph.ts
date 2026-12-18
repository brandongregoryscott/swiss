import { orderBy } from "lodash-es";
import type {
    GitHubUser,
    PullRequestSummary,
    ReviewEvent,
} from "../../shared/git/github.js";
import { DateInputError, Dates } from "../../shared/dates/dates.js";

type ReviewedPullRequest = {
    events: ReviewEvent[];
    pullRequest: PullRequestSummary;
};

type PersonStats = {
    authored: number;
    login: string;
    received: number;
    requested: number;
    reviewed: number;
};

type ReviewPair = {
    author: string;
    pullRequests: number;
    reviewer: string;
};

type ReviewGraphData = {
    pairs: ReviewPair[];
    people: PersonStats[];
};

type BuildOptions = {
    bots: boolean;
    since: Date;
};

class ReviewGraph {
    static build(
        reviewed: ReviewedPullRequest[],
        options: BuildOptions
    ): ReviewGraphData {
        const people = new Map<string, PersonStats>();
        const person = (login: string): PersonStats => {
            let stats = people.get(login);
            if (stats == null) {
                stats = {
                    authored: 0,
                    login,
                    received: 0,
                    requested: 0,
                    reviewed: 0,
                };
                people.set(login, stats);
            }
            return stats;
        };
        const pairs = new Map<string, ReviewPair>();
        const counts = (user: GitHubUser): boolean =>
            options.bots || !user.isBot;

        for (const { events, pullRequest } of reviewed) {
            const author = pullRequest.author.login;
            if (new Date(pullRequest.createdAt) >= options.since) {
                person(author).authored++;
            }
            const inWindow = events.filter(
                (event) =>
                    new Date(event.at) >= options.since &&
                    counts(event.reviewer) &&
                    event.reviewer.login !== author
            );
            const reviewers = loginsOf(inWindow, "reviewed");
            for (const reviewer of reviewers) {
                person(reviewer).reviewed++;
                person(author).received++;
                const key = `${reviewer}\n${author}`;
                const pair = pairs.get(key) ?? {
                    author,
                    pullRequests: 0,
                    reviewer,
                };
                pair.pullRequests++;
                pairs.set(key, pair);
            }
            for (const login of loginsOf(inWindow, "requested")) {
                person(login).requested++;
            }
        }

        return {
            pairs: orderBy(
                [...pairs.values()],
                ["pullRequests", "reviewer", "author"],
                ["desc", "asc", "asc"]
            ),
            people: orderBy(
                [...people.values()],
                ["reviewed", "requested", "received", "login"],
                ["desc", "desc", "desc", "asc"]
            ),
        };
    }

    static since(duration: string, now: Date, timeZone: string): Date {
        const span = Dates.parseDuration(duration).map((part) => ({
            ...part,
            amount: -Math.abs(part.amount),
        }));
        const since = Dates.addDuration(now, span, timeZone);
        if (since >= now) {
            throw new DateInputError(
                `--since ${duration} doesn't reach back any time; use something like 1mo, 2w or 30d`
            );
        }
        return since;
    }
}

function loginsOf(
    events: ReviewEvent[],
    kind: ReviewEvent["kind"]
): Set<string> {
    return new Set(
        events
            .filter((event) => event.kind === kind)
            .map((event) => event.reviewer.login)
    );
}

export type {
    BuildOptions,
    PersonStats,
    ReviewedPullRequest,
    ReviewGraphData,
    ReviewPair,
};
export { ReviewGraph };
