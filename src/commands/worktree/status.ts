import { Args } from "@oclif/core";
import { compact, isEmpty, uniq } from "lodash-es";
import path from "node:path";
import { SwissCommand } from "../../shared/command.js";
import { Git } from "../../shared/git/git.js";
import { Worktrees } from "../../topics/worktree/worktrees.js";

class WorktreeStatus extends SwissCommand {
    static override aliases = ["wt:status"];

    static override args = {
        dir: Args.string({
            default: ".",
            description: "Directory in the repo whose worktrees to show",
        }),
    };

    static override description = `Show each of a repo's git worktrees with its branch, the pull request from that branch, and whether it has uncommitted changes.

PR is the branch's open pull request on GitHub, like "#12 open" or "#12 draft", or when it has none open, its newest one, like "#9 merged". Pull requests from forks with a branch of the same name don't count. It's "—" when the branch has never had one, or the worktree is detached. Pull requests are looked up with gh, all at once; "n/a" means the lookup failed, like when gh isn't signed in to the repo's host, or origin isn't on GitHub, and why is said below the table.

STATUS and the * marking the worktree you're in are the same as in \`<%= config.bin %> worktree\`.`;

    static override examples = [
        "<%= config.bin %> <%= command.id %>",
        {
            command: "<%= config.bin %> <%= command.id %> ~/code/api",
            description: "Show the worktrees of another repo",
        },
    ];

    async run(): Promise<void> {
        const { args } = await this.parse(WorktreeStatus);
        const dir = path.resolve(args.dir);

        const worktrees = await Worktrees.list(dir);
        const [current, repo] = await Promise.all([
            Worktrees.containing(worktrees, process.cwd()),
            Git.originRepo(dir),
        ]);
        const pullRequests =
            repo == null ? null : await Worktrees.pullRequests(repo, worktrees);

        this.table(
            [
                Worktrees.STATUS_COLUMNS,
                ...worktrees.map((worktree, index) =>
                    Worktrees.statusRow(
                        worktree,
                        current,
                        pullRequests == null
                            ? "n/a"
                            : Worktrees.describePullRequest(
                                  pullRequests[index]!
                              )
                    )
                ),
            ],
            { stripes: true }
        );
        if (pullRequests == null) {
            this.log(
                this.style(
                    "dim",
                    "\norigin isn't a GitHub repo, so there are no pull requests to look up"
                )
            );
            return;
        }
        const reasons = uniq(
            compact(
                pullRequests.map((pullRequest) =>
                    pullRequest != null && "reason" in pullRequest
                        ? pullRequest.reason
                        : null
                )
            )
        );
        if (!isEmpty(reasons)) {
            this.log();
        }
        for (const reason of reasons) {
            this.log(
                this.style("dim", `Couldn't look up pull requests: ${reason}`)
            );
        }
    }
}

export default WorktreeStatus;
