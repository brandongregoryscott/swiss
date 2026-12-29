import { Args, Flags } from "@oclif/core";
import { compact } from "lodash-es";
import path from "node:path";
import type { OrgConfig } from "../../shared/config/org-config.js";
import type { GitHubRepo } from "../../shared/git/github.js";
import { SwissCommand } from "../../shared/command.js";
import { ConfigError } from "../../shared/config/config.js";
import { OrgConfigSection } from "../../shared/config/org-config.js";
import { UserError } from "../../shared/errors.js";
import { Files } from "../../shared/files.js";
import { Git } from "../../shared/git/git.js";
import { Checkout } from "../../topics/hunk/checkout.js";
import { ReviewStore } from "../../topics/hunk/review-store.js";
import { Review } from "../../topics/hunk/review.js";
import { Reviewers } from "../../topics/hunk/reviewers.js";
import { ReviewTargets } from "../../topics/hunk/target.js";

class Hunk extends SwissCommand {
    static override args = {
        target: Args.string({
            description:
                "A branch, or a pull request's number, URL, repo#number or owner/repo#number; the current branch by default",
        }),
    };

    static override cancelled = "Nothing opened";

    static override description = `Review a pull request or branch in Hunk, with comments from reviewers if you ask for them.

A branch opens its pull request if it has one. Otherwise, or with --local, it's reviewed from your clone: its commits since it split from origin's default branch, not uncommitted changes. Everything below works the same there, except that nothing is posted to or synced with GitHub. Its notes are saved separately from its pull request's.

With repo#number, the repo is the clone in that directory of the org config's rootDir, or your home directory if that isn't set. If it isn't cloned there, it's looked for in the configured org.

For a stacked branch, --base compares it with the branch below instead, so you only see its own commits. That's always reviewed from your clone, with its own saved notes.

Press A to pick reviewers to run. Each one's comments appear as it finishes. Quitting stops any still running. Your notes and theirs are saved as they're added, so running this again picks the review back up. After new commits, notes move with their code: a reviewer's note is dropped when its code is gone, and yours is listed in the side pane instead.

Reviewers are prompts in ~/reviewer-agents, listed by \`<%= config.bin %> hunk reviewers\`. They run in Claude Code, reading a temporary checkout of the pull request that's removed when you quit. A reviewer set up to can edit the description and labels of a pull request you opened.

When a reviewer groups the files into clusters, press o to read them one cluster at a time, with only that cluster's files showing. Press ) for the next cluster and ( for the previous one, and o again to show every file. It starts at the first cluster with a file you haven't viewed. Comments on files that aren't showing appear when their files do.

Press x to mark a file as viewed, or h for one hunk. Viewed files stay in sync with GitHub, and a file that changes after you viewed it is listed first when you come back. Press S to submit a review: you pick which notes to post, with reviewers' notes left out until you add them. Notes are only posted when you do that. A reviewer's notes start with its commentPrefix on GitHub, if it has one.

Press C to resolve a note and its replies, or W to resolve them as won't fix. Either key reopens them. They collapse to one short note, and the side pane keeps the full text. Reviewers are told, and resolved notes aren't offered for posting or fixing. This only happens here, not on GitHub.

Press F to send notes to a new Claude Code session that fixes them. They're all ticked to start with, except ones you've already sent: space ticks or unticks one, and enter sends them. It opens in another terminal window, on the pull request's branch: in your checkout if one has it, or a new worktree in ~/.local/share/swiss/hunk-worktrees. It replies to each note while the review is open, and leaves its changes uncommitted.

Press P to copy the same prompt instead, to paste into an agent that's already running. Copied notes count as sent. This works without a clone of the repo, and the agent is asked to check it has the pull request's branch before changing anything.

The notes you tick are remembered if you cancel, so S, F and P all open with the same ones ticked until you post, send or copy them.

A review unused for 30 days is deleted, unless it has notes you wrote.`;

    static override examples = [
        {
            command: "<%= config.bin %> <%= command.id %> 123",
            description: "Open a pull request in this repo",
        },
        {
            command: "<%= config.bin %> <%= command.id %> app#123",
            description: "Open a pull request in another repo, from anywhere",
        },
        {
            command: "<%= config.bin %> <%= command.id %> my-branch --local",
            description: "Review a branch's commits before pushing them",
        },
        {
            command:
                "<%= config.bin %> <%= command.id %> my-branch --base branch-below",
            description: "Review one branch of a stack",
        },
        {
            command:
                "<%= config.bin %> <%= command.id %> https://github.com/acme/app/pull/123 -r style -r security",
            description:
                "Start two reviewers as it opens, on a pull request in any repo",
        },
    ];

    static override flags = {
        all: Flags.boolean({
            char: "a",
            description: "Start every reviewer as it opens",
            exclusive: ["reviewer"],
        }),
        base: Flags.string({
            char: "b",
            description:
                "Review the branch in your clone, compared with this branch or commit",
        }),
        local: Flags.boolean({
            char: "l",
            description:
                "Review the branch in your clone, even if it has a pull request",
        }),
        reviewer: Flags.string({
            char: "r",
            description: "Start this reviewer as it opens; repeat it for more",
            multiple: true,
        }),
    };

    static override usage =
        "hunk [TARGET] [-a | -r <value>...] [-b <value>] [-l]";

    async run(): Promise<void> {
        const { args, flags } = await this.parse(Hunk);
        this.terminal.requireInteractive();

        // Only read when a flag needs them, so a broken one doesn't stop you reading.
        const all =
            flags.all || flags.reviewer != null ? await Reviewers.list() : [];
        const reviewers =
            flags.reviewer == null ? all : Reviewers.named(all, flags.reviewer);

        const org = await this.#org();
        const { notice, repo, root, target } = await ReviewTargets.resolve({
            base: flags.base ?? null,
            cwd: process.cwd(),
            isLocal: flags.local,
            org,
            text: args.target,
        });

        await Checkout.sweep(this.config.cacheDir);
        ReviewStore.prune(this.config.dataDir);
        const { dataDir } = this.config;
        const store =
            target.kind === "branch"
                ? ReviewStore.forBranch(
                      dataDir,
                      repo,
                      target.branch.branch,
                      flags.base
                  )
                : ReviewStore.forPullRequest(
                      dataDir,
                      repo,
                      target.pullRequest.number
                  );
        if (await Review.isOpen(store)) {
            const name =
                target.kind === "branch"
                    ? target.branch.branch
                    : `#${target.pullRequest.number}`;
            throw new UserError(
                `${name} is already open in Hunk in another terminal`
            );
        }

        const problems = await new Review({
            cacheDir: this.config.cacheDir,
            clones: await this.#clones(repo, root, org),
            repo,
            reviewers,
            store,
            target,
        }).open();
        // Once Hunk closes, since it would cover this up.
        if (notice != null) {
            this.warn(notice);
        }
        for (const problem of problems) {
            this.warn(problem);
        }
    }

    async #clones(
        repo: GitHubRepo,
        root: null | string,
        org: null | OrgConfig
    ): Promise<string[]> {
        const candidates = compact([
            root,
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

    async #org(): Promise<null | OrgConfig> {
        return OrgConfigSection.load(this.config.configDir).catch(
            (error: unknown) => {
                if (error instanceof ConfigError) {
                    return null;
                }
                throw error;
            }
        );
    }
}

export default Hunk;
