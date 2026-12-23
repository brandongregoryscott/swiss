import { Args, Flags } from "@oclif/core";
import { isEmpty } from "lodash-es";
import path from "node:path";
import { SwissCommand } from "../../shared/command.js";
import { UserError } from "../../shared/errors.js";
import { Git } from "../../shared/git/git.js";
import { Text } from "../../shared/text.js";
import { Comments } from "../../topics/hunk/comments.js";
import { ContextReview } from "../../topics/hunk/context-review.js";
import { HunkSession } from "../../topics/hunk/session.js";
import { Sidecar } from "../../topics/hunk/sidecar.js";

class HunkContextReview extends SwissCommand {
    static override args = {
        prNumber: Args.string({
            description: "Pull request number",
            required: true,
        }),
        repoPath: Args.string({
            description:
                "Local path to the repo, already registered in bootstraps",
            required: true,
        }),
    };

    static override description = `Run bootstraps' context-review agent on a pull request and push its findings into an already-open Hunk session as review comments.

Run \`hunk gh pr <pr-number>\` (or \`hunk diff\`) from inside the repo first; this never opens the Hunk TUI itself. Writes a sidecar file the Hunk pane extension reads, tagged "bootstraps-context-review".`;

    static override examples = [
        "<%= config.bin %> <%= command.id %> ~/code/api 42",
    ];

    static override flags = {
        "base-url": Flags.string({
            default: "http://localhost:8123",
            description: "bootstraps API base",
        }),
        force: Flags.boolean({
            description:
                "Re-run context review even if a session already exists",
        }),
        timeout: Flags.integer({
            default: 240,
            description: "Seconds to wait for the agent to finish",
        }),
    };

    async run(): Promise<void> {
        const { args, flags } = await this.parse(HunkContextReview);
        const prNumber = parsePrNumber(args.prNumber);
        const repoPath = path.resolve(args.repoPath);
        const repo = await Git.originRepo(repoPath);
        if (repo == null) {
            throw new UserError(
                `${Text.displayPath(repoPath)} has no origin remote swiss can read.`
            );
        }
        const slug = Sidecar.slug(repo);

        this.log(
            `Running context review for ${Text.displayPath(repoPath)} #${prNumber}...`
        );
        const { findings, focusPoints } = await ContextReview.run({
            baseUrl: flags["base-url"],
            force: flags.force,
            log: (message) => this.log(`  ${message}`),
            prNumber,
            repoPath,
            timeoutSeconds: flags.timeout,
        });

        const sidecarPath = Sidecar.write(
            slug,
            prNumber,
            "bootstraps-context-review",
            findings
        );
        this.log(
            `Wrote sidecar data for the Hunk pane extension to ${Text.displayPath(sidecarPath)}`
        );

        this.log(`Looking for a live Hunk session for ${slug}#${prNumber}...`);
        const sessionId = await HunkSession.findSessionId(
            repoPath,
            repo,
            prNumber
        );
        const knownFiles = await HunkSession.knownFiles(sessionId);

        const { comments, skipped } = Comments.build({
            author: "bootstraps-context-review",
            findings,
            focusPoints,
            knownFiles,
        });
        if (isEmpty(comments)) {
            throw new UserError(
                "Nothing to send: none of the context review's files match the loaded Hunk diff."
            );
        }

        this.log(
            `Applying ${Text.pluralize(comments.length, "comment")} to Hunk session ${sessionId}...`
        );
        const result = await HunkSession.applyComments(sessionId, comments);
        this.log(result);

        if (!isEmpty(skipped)) {
            this.log(
                `\nSkipped ${Text.pluralize(skipped.length, "item")} whose file isn't in the loaded Hunk diff:`
            );
            for (const reason of skipped) {
                this.log(`  - ${reason}`);
            }
        }
    }
}

function parsePrNumber(raw: string): number {
    const prNumber = Number(raw);
    if (!Number.isInteger(prNumber) || prNumber <= 0) {
        throw new UserError(`"${raw}" is not a valid PR number.`);
    }
    return prNumber;
}

export default HunkContextReview;
