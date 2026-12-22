import { isEmpty, uniq } from "lodash-es";
import { DeployConfigSection } from "../../shared/config/deploy-config.js";
import {
    DeployCommand,
    WAIT_FLAGS,
    WAIT_HELP,
} from "../../topics/deploy/command.js";
import { Deploys } from "../../topics/deploy/deploys.js";

class DeployUse extends DeployCommand {
    static override description = `Deploy worktrees to their repos' deploy checkouts, uncommitted changes and untracked files included.

A deploy checkout is a fixed worktree of a repo that a long-running dev environment, like Tilt or docker compose watch, is pointed at once. Deploying moves it onto other code, which the environment picks up like any other edit, so its config never changes when you switch what's running.

Each WORKTREE is a directory in a worktree, the current one when none is given. Instead of a path, it can be a worktree's branch or directory name, the number of the pull request from a worktree's branch, like 6100 or #6100, or main or master for a repo's main worktree, whichever branch it has checked out. These are looked up in the worktrees of every repo to deploy, and pull requests on GitHub with gh, where the open one wins when the number matches in more than one repo. A path that exists always wins.

Each worktree's files are snapshotted into a commit no branch points to, so its own index and git status stay as they are. A worktree with nothing uncommitted deploys its HEAD. Every path is checked before anything moves, and each checkout is created the first time it's deployed to. Its files git ignores, like node_modules, are kept between deploys, and the repo's copy files are copied in from its main clone every time.

${WAIT_HELP}

Run \`<%= config.bin %> deploy status\` to see what each checkout is running.

${DeployConfigSection.HELP}`;

    static override examples = [
        {
            command: "<%= config.bin %> <%= command.id %>",
            description: "Deploy the worktree you're in",
        },
        {
            command:
                "<%= config.bin %> <%= command.id %> ~/code/api/.worktrees/feature ~/code/web",
            description: "Deploy worktrees of two repos at once",
        },
        {
            command: "<%= config.bin %> <%= command.id %> 6100",
            description:
                "Deploy the worktree with pull request #6100's branch checked out",
        },
        {
            command: "<%= config.bin %> <%= command.id %> feature/login",
            description: "Deploy the worktree with branch feature/login",
        },
        {
            command: "<%= config.bin %> <%= command.id %> main",
            description: "Deploy the repo's main worktree",
        },
    ];

    static override flags = {
        ...WAIT_FLAGS,
    };

    static override strict = false;

    static override usage =
        "deploy use [WORKTREE...] [--no-wait] [--timeout <value>]";

    async run(): Promise<void> {
        const { argv, flags } = await this.parse(DeployUse);
        const limit = this.waitLimit(flags);
        const queries = uniq(argv as string[]);
        const config = await DeployConfigSection.load(this.config.configDir);

        const targets = await Deploys.planUse(
            config.repos,
            isEmpty(queries) ? ["."] : queries
        );
        await Deploys.requireCopies(targets.map((target) => target.repo));

        const since = new Date();
        for (const target of targets) {
            const deploy = await Deploys.deployWorktree(
                this.config.dataDir,
                target
            );
            this.log(await Deploys.summary(target.repo, deploy));
        }
        await this.waitForTilt(
            targets.map((target) => target.repo),
            since,
            limit
        );
    }
}

export default DeployUse;
