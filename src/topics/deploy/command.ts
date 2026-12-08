import { Flags } from "@oclif/core";
import { difference, isEmpty } from "lodash-es";
import type { DeployRepo } from "../../shared/config/deploy-config.js";
import type { TiltWait } from "./tilt.js";
import { SwissCommand } from "../../shared/command.js";
import { Dates } from "../../shared/dates/dates.js";
import { UserError } from "../../shared/errors.js";
import { Tilt } from "./tilt.js";

type WaitFlags = {
    timeout: string;
    wait: boolean;
};

type WaitLimit = {
    ms: number;
    text: string;
};

const WAIT_FLAGS = {
    timeout: Flags.string({
        default: "10m",
        description:
            "How long to wait for Tilt to finish rebuilding, like 90s or 15m",
    }),
    wait: Flags.boolean({
        allowNo: true,
        default: true,
        description:
            "Wait for Tilt to rebuild what it runs from the deploy checkouts",
    }),
};

const WAIT_HELP = `When Tilt is running, the command then waits for it to notice the change and rebuild every resource that watches files in the deploy checkouts, and says what was rebuilt. It exits 1 when a rebuild fails, or is still going after --timeout. --no-wait returns as soon as the checkouts have moved, which is also what happens when Tilt isn't running or isn't watching them. Tilt is found the way \`tilt get\` finds it, so TILT_PORT and TILT_HOST pick one started with --port or --host.`;

const NOTICING = "Waiting for Tilt to notice the change";

const SETTLING = "Checking Tilt has finished";

abstract class DeployCommand extends SwissCommand {
    protected async waitForTilt(
        repos: DeployRepo[],
        since: Date,
        limit: null | WaitLimit
    ): Promise<void> {
        if (limit == null) {
            return;
        }
        const spinner = this.terminal.spinner({ indicator: "timer" });
        spinner.start(NOTICING);
        const result = await Tilt.wait({
            checkouts: repos.map((repo) => repo.checkout),
            deadline: new Date(Date.now() + limit.ms),
            onProgress: (progress) => {
                const activity = Tilt.describeActivity(progress);
                if (activity != null) {
                    spinner.message(`Tilt: ${activity}`);
                } else {
                    spinner.message(progress.settled ? SETTLING : NOTICING);
                }
            },
            since,
        });
        spinner.clear();
        this.#report(repos, result, limit);
    }

    protected waitLimit(flags: WaitFlags): null | WaitLimit {
        if (!flags.wait) {
            return null;
        }
        const now = new Date();
        const ms =
            Dates.addDuration(
                now,
                Dates.parseDuration(flags.timeout),
                Dates.timeZone()
            ).getTime() - now.getTime();
        if (ms <= 0) {
            throw new UserError(
                `--timeout must be a duration in the future, like 90s or 15m, got ${flags.timeout}`
            );
        }
        return { ms, text: flags.timeout };
    }

    #report(repos: DeployRepo[], result: TiltWait, limit: WaitLimit): void {
        if (result.kind === "unavailable") {
            this.log(
                this.style(
                    "dim",
                    "Tilt isn't running, so there was no rebuild to wait for"
                )
            );
            return;
        }
        const unwatched = repos.filter((repo) =>
            isEmpty(Tilt.watching(result.resources, [repo.checkout]))
        );
        for (const repo of unwatched) {
            this.log(
                this.style(
                    "dim",
                    `Tilt isn't watching ${repo.name}'s checkout, so there was no rebuild to wait for`
                )
            );
        }
        if (unwatched.length === repos.length) {
            return;
        }

        const { progress } = result;
        for (const resource of progress.failed) {
            this.failed = true;
            this.log(
                `${this.style("red", "Not live:")} ${Tilt.failure(resource)}`
            );
        }
        if (result.kind === "timed out") {
            const activity = Tilt.describeActivity(progress);
            this.failed = true;
            this.log(
                `${this.style("red", `Not live after ${limit.text}:`)} ${activity == null ? "Tilt hasn't noticed the change" : `Tilt is still ${activity}`}`
            );
        }
        const rebuilt = difference(progress.rebuilt, progress.failed);
        if (!isEmpty(rebuilt)) {
            this.log(
                this.style(
                    "green",
                    `Live: Tilt rebuilt ${rebuilt.map((resource) => resource.name).join(", ")}`
                )
            );
        } else if (result.kind === "settled" && isEmpty(progress.failed)) {
            this.log(this.style("green", "Live: Tilt had nothing to rebuild"));
        }
    }
}

export type { WaitFlags };
export { DeployCommand, WAIT_FLAGS, WAIT_HELP };
