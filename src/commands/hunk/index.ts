import { Args, Flags } from "@oclif/core";
import { compact, isEmpty } from "lodash-es";
import path from "node:path";
import type { GitHubRepo } from "../../shared/git/github.js";
import type { ReviewStore as Store } from "../../topics/hunk/review-store.js";
import type { Reviewer } from "../../topics/hunk/reviewers.js";
import { SwissCommand } from "../../shared/command.js";
import { ConfigError } from "../../shared/config/config.js";
import { OrgConfigSection } from "../../shared/config/org-config.js";
import { UserError } from "../../shared/errors.js";
import { Files } from "../../shared/files.js";
import { Git } from "../../shared/git/git.js";
import { GitHub } from "../../shared/git/github.js";
import { Checkout } from "../../topics/hunk/checkout.js";
import { PullRequestRefs } from "../../topics/hunk/pull-request-ref.js";
import { ReviewStore } from "../../topics/hunk/review-store.js";
import { Review } from "../../topics/hunk/review.js";
import { Reviewers } from "../../topics/hunk/reviewers.js";

type PickOptions = {
    headSha: string;
    reviewers: Reviewer[];
    store: Store;
};

class Hunk extends SwissCommand {
    static override args = {
        pullRequest: Args.string({
            description:
                "The pull request's number, URL or owner/repo#number; the current branch's by default",
        }),
    };

    static override cancelled = "Nothing opened";

    static override description = `Review a pull request in Hunk, with comments from the reviewers you pick.

Hunk opens right away, and each reviewer's comments appear as it finishes. Quitting stops any still running. Your notes and theirs are saved as they're added, so running this again picks the review back up. After new commits, notes move with their code: a reviewer's note is dropped when its code is gone, and yours is listed in the side pane instead.

Reviewers are prompts in ~/reviewer-agents, listed by \`<%= config.bin %> hunk reviewers\`. They run in Claude Code, reading a temporary checkout of the pull request that's removed when you quit. A reviewer set up to can edit the description and labels of a pull request you opened.

Press x to mark a file as viewed, or h for one hunk. Viewed files stay in sync with GitHub, and a file that changes after you viewed it is listed first when you come back. Press S to submit a review: you pick which notes to post, with reviewers' notes left out until you add them. Notes are only posted when you do that.

Press C to resolve a note and its replies, or W to resolve them as won't fix. Either key reopens them. They collapse to one short note, and the side pane keeps the full text. Reviewers are told, and resolved notes aren't offered for posting or fixing. This only happens here, not on GitHub.

Press F to send notes to a new Claude Code session that fixes them. They're all ticked to start with, except ones you've already sent: space ticks or unticks one, and enter sends them. It opens in another terminal window, on the pull request's branch: in your checkout if one has it, or a new worktree in ~/.local/share/swiss/hunk-worktrees. It replies to each note while the review is open, and leaves its changes uncommitted.

A review unused for 30 days is deleted, unless it has notes you wrote.`;

    static override examples = [
        {
            command: "<%= config.bin %> <%= command.id %> 123",
            description: "Pick reviewers for a pull request in this repo",
        },
        {
            command: "<%= config.bin %> <%= command.id %> 123 --no-reviewers",
            description: "Read it, with the notes saved last time",
        },
        {
            command:
                "<%= config.bin %> <%= command.id %> https://github.com/acme/app/pull/123 -r style -r security",
            description: "Run two reviewers on a pull request in any repo",
        },
    ];

    static override flags = {
        all: Flags.boolean({
            char: "a",
            description: "Run every reviewer",
            exclusive: ["no-reviewers", "reviewer"],
        }),
        "no-reviewers": Flags.boolean({
            char: "n",
            description: "Open it without running any",
            exclusive: ["all", "reviewer"],
        }),
        reviewer: Flags.string({
            char: "r",
            description: "Run this reviewer; repeat it for more",
            multiple: true,
        }),
    };

    static override usage = "hunk [PULLREQUEST] [-a | -n | -r <value>...]";

    async run(): Promise<void> {
        const { args, flags } = await this.parse(Hunk);
        this.terminal.requireInteractive();

        const { number, repo } = await PullRequestRefs.resolve(
            args.pullRequest,
            process.cwd()
        );
        const reviewers = flags["no-reviewers"] ? [] : await Reviewers.list();
        const named =
            flags.reviewer == null
                ? null
                : Reviewers.named(reviewers, flags.reviewer);

        await Checkout.sweep(this.config.cacheDir);
        ReviewStore.prune(this.config.dataDir);
        const store = ReviewStore.forPullRequest(
            this.config.dataDir,
            repo,
            number
        );
        const [pullRequest, viewer, isOpen] = await Promise.all([
            GitHub.pullRequestDetails(repo, number),
            GitHub.viewer(repo.host),
            Review.isOpen(store),
        ]);
        if (isOpen) {
            throw new UserError(
                `#${number} is already open in Hunk in another terminal`
            );
        }

        const chosen =
            named ??
            (flags.all || isEmpty(reviewers)
                ? reviewers
                : await this.#pick({
                      headSha: pullRequest.headSha,
                      reviewers,
                      store,
                  }));
        const problems = await new Review({
            cacheDir: this.config.cacheDir,
            clones: await this.#clones(repo),
            pullRequest,
            repo,
            reviewers: chosen,
            store,
            viewer,
        }).open();
        for (const problem of problems) {
            this.warn(problem);
        }
    }

    async #clones(repo: GitHubRepo): Promise<string[]> {
        const org = await OrgConfigSection.load(this.config.configDir).catch(
            (error: unknown) => {
                if (error instanceof ConfigError) {
                    return null;
                }
                throw error;
            }
        );
        const candidates = compact([
            await Git.repoRoot(process.cwd()),
            path.join(
                Files.expandHome(
                    org?.rootDir ?? OrgConfigSection.DEFAULTS.rootDir
                ),
                repo.name
            ),
        ]);
        const exists = await Promise.all(
            candidates.map((candidate) => Files.isDirectory(candidate))
        );
        return candidates.filter((_, index) => exists[index] === true);
    }

    #pick(options: PickOptions): Promise<Reviewer[]> {
        const { headSha, reviewers, store } = options;
        const reports = store.reports();
        return this.terminal.answer(
            this.terminal.prompts.multiselect<Reviewer>({
                message:
                    "Which reviewers should look at it? (Space to pick, Enter with none to just read)",
                options: reviewers.map((reviewer) => {
                    const reviewed = reports.find(
                        (report) => report.reviewer === reviewer.name
                    )?.headSha;
                    const history =
                        reviewed == null
                            ? null
                            : reviewed === headSha
                              ? "already reviewed this version"
                              : "reviewed before the latest commits";
                    return {
                        hint: compact([reviewer.description, history]).join(
                            "; "
                        ),
                        label: reviewer.name,
                        value: reviewer,
                    };
                }),
                required: false,
            })
        );
    }
}

export default Hunk;
