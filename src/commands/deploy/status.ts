import { Flags } from "@oclif/core";
import { difference, isEmpty, uniq } from "lodash-es";
import type { DeployStatus as DeployStatusEntry } from "../../topics/deploy/deploys.js";
import { SwissCommand } from "../../shared/command.js";
import { DeployConfigSection } from "../../shared/config/deploy-config.js";
import { Text } from "../../shared/text.js";
import { DeployError, Deploys } from "../../topics/deploy/deploys.js";
import { Tilt } from "../../topics/deploy/tilt.js";

type JsonEntry = {
    commit: null | string;
    deployedAt: null | string;
    repo: string;
    source: null | string;
    state: string;
    tilt: string;
};

class DeployStatus extends SwissCommand {
    static override description = `Show what each deploy checkout is running, and whether its source has changed since.

STATUS is "up to date" when the checkout still matches what it was deployed from: a worktree's files, uncommitted ones included, or a branch's commit as of the last fetch. "worktree changed" or "branch moved on" means deploying it again would change what's running. "changed outside swiss" means the checkout was moved by something else, so where its commit came from isn't known.

TILT is what Tilt is doing with the resources that watch files in the checkout: "live" when they're built and running, or which are "building", "queued", "starting", have a "build failed" or "runtime error", or "needs trigger" for a manual resource with changes it hasn't built. "not watched" means no Tilt resource watches the checkout, and it's blank when Tilt isn't running.

Without repo names, every repo is shown. --json prints one object per repo instead of a table, for scripting.

What's been deployed is kept in ${Deploys.DISPLAY_PATH}.

${DeployConfigSection.HELP}`;

    static override examples = [
        "<%= config.bin %> <%= command.id %>",
        "<%= config.bin %> <%= command.id %> api --json",
    ];

    static override flags = {
        json: Flags.boolean({
            description: "Print one JSON object per repo instead of a table",
        }),
    };

    static override strict = false;

    static override usage = "deploy status [REPO...] [--json]";

    async run(): Promise<void> {
        const { argv, flags } = await this.parse(DeployStatus);
        const names = uniq(argv as string[]);
        const config = await DeployConfigSection.load(this.config.configDir);

        const unknown = difference(
            names,
            config.repos.map((repo) => repo.name)
        );
        if (!isEmpty(unknown)) {
            throw new DeployError(
                `${unknown.join(", ")} ${unknown.length === 1 ? "isn't a repo" : "aren't repos"} to deploy; pick from ${config.repos.map((repo) => repo.name).join(", ")}`
            );
        }
        const repos = isEmpty(names)
            ? config.repos
            : config.repos.filter((repo) => names.includes(repo.name));

        const state = await Deploys.load(this.config.dataDir);
        const [statuses, resources] = await Promise.all([
            Promise.all(
                repos.map((repo) => Deploys.status(repo, state[repo.name]))
            ),
            Tilt.resources(),
        ]);

        if (flags.json) {
            this.log(
                JSON.stringify(
                    statuses.map((status) => toJson(status, resources))
                )
            );
            return;
        }

        this.table([
            Deploys.COLUMNS,
            ...statuses.map((status) =>
                Deploys.row(status, tiltOf(status, resources))
            ),
        ]);
        if (resources == null) {
            this.log(
                this.style("dim", "\nTilt isn't running, so TILT is blank")
            );
        }
        this.log(
            this.style(
                "dim",
                `\nCheckouts are in ${Text.displayPath(config.dir)}`
            )
        );
    }
}

function tiltOf(
    status: DeployStatusEntry,
    resources: Awaited<ReturnType<typeof Tilt.resources>>
): string {
    return resources == null
        ? ""
        : Tilt.describe(Tilt.watching(resources, [status.repo.checkout]));
}

function toJson(
    status: DeployStatusEntry,
    resources: Awaited<ReturnType<typeof Tilt.resources>>
): JsonEntry {
    const { deploy } = status;
    return {
        commit: status.commit,
        deployedAt: deploy?.deployedAt ?? null,
        repo: status.repo.name,
        source: deploy == null ? null : Deploys.source(deploy.source),
        state: status.state,
        tilt: tiltOf(status, resources),
    };
}

export default DeployStatus;
