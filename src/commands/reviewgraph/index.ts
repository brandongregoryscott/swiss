import { Flags } from "@oclif/core";
import { format } from "date-fns";
import { isEmpty } from "lodash-es";
import { SwissCommand } from "../../shared/command.js";
import { Concurrency } from "../../shared/concurrency.js";
import { OrgConfigSection } from "../../shared/config/org-config.js";
import { Dates } from "../../shared/dates/dates.js";
import { UserError } from "../../shared/errors.js";
import { GitHub } from "../../shared/git/github.js";
import { Text } from "../../shared/text.js";
import { ReviewCache } from "../../topics/reviewgraph/cache.js";
import { ReviewChart } from "../../topics/reviewgraph/chart.js";
import { PullRequests } from "../../topics/reviewgraph/pull-requests.js";
import { ReviewGraph } from "../../topics/reviewgraph/review-graph.js";

const DEFAULT_COLUMNS = 80;

class ReviewGraphCommand extends SwissCommand {
    static override description = `Show who's reviewing pull requests across the org, and whose they review.

Every pull request in the org updated in the window is found with GitHub's search, and its timeline is read for the reviews submitted and the review requests made in the window. Everything goes through gh's REST API, so it doesn't use up the GraphQL rate limit, but it takes one request per pull request against the 5,000 an hour gh gets, and stops before reading any when there aren't enough left.

Search results and timelines are cached, so running it again only searches for pull requests updated since the last run, and only reads the timelines of ones updated since they were cached. Pass --refresh to search and read them all again. When GitHub's search rate limit of 30 requests a minute runs out, which a first run looking back a few months can do, it waits for the limit to reset.

For each person:

${Text.definitionList([
    ["REVIEWED", "Pull requests they reviewed"],
    ["REQUESTED", "Pull requests they were asked to review"],
    ["AUTHORED", "Pull requests they opened"],
    [
        "RECEIVED",
        "Reviews on their pull requests, one per reviewer per pull request",
    ],
])}

Each person's bar sets the pull requests they authored, growing left, against the ones they reviewed, growing right, on the same scale.

Then each reviewer and author pair, with how many of the author's pull requests the reviewer reviewed.

Reviewing a pull request several times counts once, as does being asked to more than once. Authors replying on their own pull requests don't count as reviewing them, and requests for a team don't count toward anyone's REQUESTED. Reviews and requests by bots, like Copilot, are left out unless --bots is passed; pull requests bots open still count.

Repos the org's ignore list matches are left out. Uses the same "${OrgConfigSection.NAME}" settings as \`org sync\`; see \`<%= config.bin %> org sync --help\`.`;

    static override examples = [
        "<%= config.bin %> <%= command.id %>",
        {
            command: "<%= config.bin %> <%= command.id %> --since 2w",
            description: "Look back two weeks",
        },
        {
            command: "<%= config.bin %> <%= command.id %> --min 3",
            description:
                "Only list reviewer and author pairs with at least three pull requests",
        },
        {
            command:
                "<%= config.bin %> <%= command.id %> --json | jq '.pairs[:5]'",
            description: "Print the five busiest reviewer and author pairs",
        },
    ];

    static override flags = {
        bots: Flags.boolean({
            description: "Count reviews and review requests by bots too",
        }),
        concurrency: Flags.integer({
            char: "c",
            default: 8,
            description: "Number of pull requests to read at once",
            min: 1,
        }),
        json: Flags.boolean({
            description: "Print JSON, for piping to jq",
        }),
        min: Flags.integer({
            default: 1,
            description:
                "Leave out reviewer and author pairs with fewer pull requests than this",
            min: 1,
        }),
        refresh: Flags.boolean({
            description:
                "Search and read every timeline again instead of using the cache",
        }),
        since: Flags.string({
            char: "s",
            default: "1mo",
            description: "How far back to look, like 1mo, 30d or 2w",
        }),
    };

    async run(): Promise<void> {
        const { flags } = await this.parse(ReviewGraphCommand);
        const config = await OrgConfigSection.load(this.config.configDir);
        const now = new Date();
        const since = ReviewGraph.since(flags.since, now, Dates.timeZone());
        const sinceLabel = format(since, "yyyy-MM-dd HH:mm");

        const cache = await ReviewCache.load(
            ReviewCache.file(this.config.cacheDir, config)
        );

        const progress = this.terminal.spinner();
        const searching = `Searching ${config.name} for pull requests updated since ${sinceLabel}`;
        progress.start(searching);
        const found = await PullRequests.updatedSince(since, {
            cached: flags.refresh ? null : cache.search,
            ignore: config.ignore,
            now,
            source: PullRequests.source(config, (until) => {
                progress.message(
                    `${searching}, waiting until ${format(until, "HH:mm:ss")} for GitHub's search rate limit`
                );
            }),
        }).catch((error: unknown) => {
            progress.clear();
            throw error;
        });
        cache.search = found.search;
        const { incomplete, pullRequests } = found;

        let reviewed;
        try {
            if (flags.refresh) {
                cache.forget(pullRequests);
            }
            const uncached = pullRequests.filter(
                (pullRequest) => cache.get(pullRequest) == null
            ).length;
            const rateLimit =
                uncached === 0 ? null : await GitHub.rateLimit(config.scmHost);
            if (rateLimit != null && rateLimit.remaining < uncached) {
                throw new UserError(
                    `Reading ${Text.pluralize(uncached, "pull request")} takes as many requests, but only ${Text.number(rateLimit.remaining)} are left until ${format(rateLimit.reset, "HH:mm")}; try a shorter --since`
                );
            }

            reviewed = await Concurrency.inOrder(
                pullRequests,
                flags.concurrency,
                async (pullRequest) => ({
                    events: await cache.events(pullRequest, () =>
                        GitHub.reviewEvents(
                            {
                                host: config.scmHost,
                                name: pullRequest.repo,
                                owner: config.name,
                            },
                            pullRequest.number
                        )
                    ),
                    pullRequest,
                }),
                (_, _pullRequest, index) => {
                    progress.message(
                        `Reading reviews on ${Text.number(index + 1)} of ${Text.pluralize(pullRequests.length, "pull request")}`
                    );
                }
            );
        } finally {
            progress.clear();
            await cache.save(now);
        }

        if (incomplete) {
            this.warn(
                "Some pull requests were left out, since search matched more than it returns even for a minute of updates"
            );
        }

        const built = ReviewGraph.build(reviewed, { bots: flags.bots, since });
        const graph = {
            ...built,
            pairs: built.pairs.filter((pair) => pair.pullRequests >= flags.min),
        };
        if (flags.json) {
            this.log(
                JSON.stringify(
                    {
                        cached: cache.hits,
                        org: config.name,
                        pullRequests: pullRequests.length,
                        since: since.toISOString(),
                        ...graph,
                    },
                    null,
                    2
                )
            );
            return;
        }
        if (isEmpty(graph.people)) {
            this.log(
                `No pull requests in ${config.name} updated since ${sinceLabel}`
            );
            return;
        }

        const chartOptions = {
            style: this.style.bind(this),
            width: this.terminal.width ?? DEFAULT_COLUMNS,
        };
        for (const line of ReviewChart.people(graph.people, chartOptions)) {
            this.log(line);
        }
        if (!isEmpty(graph.pairs)) {
            this.log("");
            for (const line of ReviewChart.pairs(graph.pairs, chartOptions)) {
                this.log(line);
            }
        }
        this.log(
            this.style(
                "dim",
                `\n${Text.pluralize(pullRequests.length, "pull request")} in ${config.name} updated since ${sinceLabel}, ${Text.number(cache.hits)} read from the cache`
            )
        );
    }
}

export default ReviewGraphCommand;
