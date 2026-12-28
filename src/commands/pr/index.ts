import { Flags } from "@oclif/core";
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
import { PullRequests } from "../../topics/pr/pull-requests.js";

const SCM_HOST = "github.com";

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
    };

    async run(): Promise<void> {
        const { args, flags } = await this.parse(PrCommand);

        const progress = this.terminal.spinner();
        progress.start("Looking up your pull requests");
        const { hiddenDrafts, pullRequests } = await PullRequests.load({
            drafts: flags.drafts,
            scmHost: SCM_HOST,
        }).finally(() => progress.clear());

        const now = new Date();
        const matching = pullRequests.filter((listed) =>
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
        ]).join("\n");

        await this.listItems<ListedPullRequest>({
            action: "open it in the browser",
            choice: (listed) => ({
                hint: compact([
                    `${listed.status} for ${PullRequests.waiting(listed, now)}`,
                    listed.checks == null ||
                    PullRequests.describeChecks(listed.checks) === "—"
                        ? null
                        : `checks ${PullRequests.describeChecks(listed.checks)}`,
                    PullRequests.describeReviewers(listed.reviewers),
                ]).join(", "),
                label: `${listed.pullRequest.repo.name}#${listed.pullRequest.number} ${listed.pullRequest.title}`,
            }),
            columns: PullRequests.COLUMNS,
            dim: (listed) => listed.status === "draft",
            empty: emptyMessage(args.search, hiddenDrafts),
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
