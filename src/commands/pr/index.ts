import { Flags } from "@oclif/core";
import { formatDistanceStrict } from "date-fns";
import { compact, isEmpty, uniq } from "lodash-es";
import type { ListedPullRequest } from "../../topics/pr/pull-requests.js";
import { Browser } from "../../shared/browser.js";
import {
    LIST_FLAGS,
    listHelp,
    searchArg,
    SwissCommand,
} from "../../shared/command.js";
import { matchesSearch } from "../../shared/listing.js";
import { Text } from "../../shared/text.js";
import { PullRequestCache } from "../../topics/pr/cache.js";
import { PullRequests } from "../../topics/pr/pull-requests.js";

type LookUp = {
    cachedAt: Date | null;
    pullRequests: ListedPullRequest[];
};

const SCM_HOST = "github.com";

const PICKER_MARKS_WIDTH = 6;

class PrCommand extends SwissCommand {
    static override aliases = ["prs"];

    static override args = {
        search: searchArg("pull requests", "repo, title or status"),
    };

    static override description = `List the pull requests you have open on GitHub, with what each is waiting on.

${listHelp("open it in the browser")}

They're sorted by STATUS, in this order, then by how long they've been WAITING, longest first:

${Text.definitionList([
    [
        "ready to merge",
        "You can merge it: GitHub allows it, and no checks are running",
    ],
    ["changes requested", "A reviewer asked for changes"],
    ["checks failing", "A check or commit status failed"],
    ["conflicts", "It conflicts with its base branch"],
    [
        "commented",
        "Reviewed with comments, but not approved, and nobody's review is requested",
    ],
    [
        "approved",
        "Approved, but something else blocks merging, like a check that's still running",
    ],
    [
        "awaiting review",
        "Someone's review is requested and they haven't reviewed since",
    ],
    ["no reviewers", "Nobody's review is requested and nobody has reviewed it"],
    ["draft", "A draft, only listed with --drafts"],
])}

WAITING is how long since the oldest review request that's still open, for one awaiting review, and otherwise since its last review, or since it was opened or marked ready when it has none. Reviews from bots and from you don't count.

REVIEWERS are the people and @teams whose review is requested, then the people who've reviewed it: ✓ approved, ✗ requested changes and • commented.

The picker shows the same columns, with checks as ✓ passing, ✗ failing and ● running. Reviewers are left out when the terminal is too narrow for them.

The list is cached for two minutes, whatever the search and flags. --refresh looks everything up again.

Everything is looked up with GitHub's REST API rather than GraphQL, which has its own rate limit: one search, then four requests for each pull request that isn't a draft, and one for each repo to see whether you can merge into it.`;

    static override examples = [
        "<%= config.bin %> <%= command.id %>",
        {
            command: "<%= config.bin %> <%= command.id %> 'awaiting review'",
            description: "Show the ones still waiting on a reviewer",
        },
        {
            command: "<%= config.bin %> <%= command.id %> dashboard --drafts",
            description: "Show the ones in the dashboard repo, drafts included",
        },
    ];

    static override flags = {
        ...LIST_FLAGS,
        drafts: Flags.boolean({
            char: "d",
            description: "Include draft pull requests",
        }),
        refresh: Flags.boolean({
            char: "r",
            description: "Look everything up again instead of using the cache",
        }),
    };

    async run(): Promise<void> {
        const { args, flags } = await this.parse(PrCommand);

        const progress = this.terminal.spinner();
        progress.start("Looking up your pull requests");
        const { cachedAt, pullRequests } = await this.#lookUp(
            flags.refresh
        ).finally(() => progress.clear());

        const now = new Date();
        const shown = flags.drafts
            ? pullRequests
            : pullRequests.filter((listed) => !listed.pullRequest.isDraft);
        const hiddenDrafts = pullRequests.length - shown.length;
        const cacheNote =
            cachedAt == null
                ? null
                : `Looked up ${formatDistanceStrict(cachedAt, now)} ago; --refresh looks again`;
        const matching = shown.filter((listed) =>
            matchesSearch(args.search, [
                `${listed.pullRequest.repo.owner}/${listed.pullRequest.repo.name}`,
                listed.pullRequest.title,
                listed.status,
            ])
        );
        const reasons = uniq(compact(matching.map((listed) => listed.reason)));
        const footer = compact([
            hiddenDrafts > 0
                ? `${Text.pluralize(hiddenDrafts, "draft")} not shown; --drafts includes them`
                : null,
            ...reasons.map((reason) => `Couldn't look some up: ${reason}`),
            cacheNote,
        ]).join("\n");
        const labels = PullRequests.labels(matching, {
            now,
            style: this.style.bind(this),
            width: this.terminal.promptWidth - PICKER_MARKS_WIDTH,
        });

        await this.listItems<ListedPullRequest>({
            action: "open it in the browser",
            choice: (listed, index) => ({
                label: labels[index]!,
                searchText: [
                    ...PullRequests.row(listed, now),
                    listed.pullRequest.repo.owner,
                ].join(" "),
            }),
            columns: PullRequests.COLUMNS,
            dim: (listed) => listed.status === "draft",
            empty: compact([
                emptyMessage(args.search, hiddenDrafts),
                cacheNote,
            ]).join("\n"),
            footer: isEmpty(footer) ? null : footer,
            items: matching,
            noun: ["pull request", "pull requests"],
            async open(listed) {
                await Browser.open(listed.pullRequest.url);
                return `Opened ${listed.pullRequest.url}`;
            },
            row: (listed) => PullRequests.row(listed, now),
            table: flags.table,
            title: "Your open pull requests",
            verb: "Opened",
        });
    }

    async #lookUp(refresh: boolean): Promise<LookUp> {
        const cache = new PullRequestCache(this.config.cacheDir, SCM_HOST);
        const cached = refresh ? null : await cache.load();
        if (cached != null) {
            return { cachedAt: cached.at, pullRequests: cached.pullRequests };
        }
        const pullRequests = await PullRequests.load(SCM_HOST);
        await cache.save(pullRequests);
        return { cachedAt: null, pullRequests };
    }
}

function emptyMessage(
    search: string | undefined,
    hiddenDrafts: number
): string {
    const which =
        hiddenDrafts > 0
            ? "open pull requests that aren't drafts"
            : "open pull requests";
    const hint = hiddenDrafts > 0 ? "; --drafts includes them" : "";
    return search == null
        ? `You have no ${which}${hint}`
        : `None of your ${which} match "${search}"${hint}`;
}

export default PrCommand;
