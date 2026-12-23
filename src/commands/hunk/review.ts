import { Args, Flags } from "@oclif/core";
import { isEmpty } from "lodash-es";
import path from "node:path";
import type { Comment } from "../../topics/hunk/comments.js";
import { SwissCommand } from "../../shared/command.js";
import { settle, UserError } from "../../shared/errors.js";
import { Git } from "../../shared/git/git.js";
import { GitHub } from "../../shared/git/github.js";
import { Text } from "../../shared/text.js";
import { Comments } from "../../topics/hunk/comments.js";
import { Personas } from "../../topics/hunk/personas.js";
import { HunkSession } from "../../topics/hunk/session.js";
import { Sidecar } from "../../topics/hunk/sidecar.js";

class HunkReview extends SwissCommand {
    static override args = {
        prNumber: Args.string({
            description: "Pull request number",
            required: true,
        }),
        repoPath: Args.string({
            description: "Local path to the repo",
            required: true,
        }),
    };

    static override description = `Run every registered persona reviewer against a pull request's diff and push their findings into an already-open Hunk session as review comments.

Personas are markdown checklists in ~/reviewer-agents (or $SWISS_REVIEWER_AGENTS_DIR), one file per persona, named <persona>.md. Run \`<%= config.bin %> hunk personas\` to see what's registered. Run \`hunk gh pr <pr-number>\` (or \`hunk diff\`) from inside the repo first; this never opens the Hunk TUI itself.`;

    static override examples = [
        "<%= config.bin %> <%= command.id %> ~/code/api 42",
        "<%= config.bin %> <%= command.id %> ~/code/api 42 --persona vadim --persona ramon",
    ];

    static override flags = {
        persona: Flags.string({
            description:
                "Persona to run; can be given more than once. Defaults to every persona registered",
            multiple: true,
        }),
    };

    async run(): Promise<void> {
        const { args, flags } = await this.parse(HunkReview);
        const prNumber = parsePrNumber(args.prNumber);
        const repoPath = path.resolve(args.repoPath);
        const repo = await Git.originRepo(repoPath);
        if (repo == null) {
            throw new UserError(
                `${Text.displayPath(repoPath)} has no origin remote swiss can read.`
            );
        }
        const slug = Sidecar.slug(repo);

        const names =
            flags.persona ??
            (await Personas.list()).map((persona) => persona.name);
        if (isEmpty(names)) {
            throw new UserError(
                `No personas registered in ${Text.displayPath(Personas.directory())}; add a <name>.md file there first.`
            );
        }

        this.log(`Fetching diff for ${slug}#${prNumber}...`);
        const diff = await GitHub.pullRequestDiff(repo, prNumber);

        this.log(`Looking for a live Hunk session for ${slug}#${prNumber}...`);
        const sessionId = await HunkSession.findSessionId(
            repoPath,
            repo,
            prNumber
        );
        const knownFiles = await HunkSession.knownFiles(sessionId);

        this.log(
            `Running ${Text.pluralize(names.length, "persona")}: ${names.join(", ")}`
        );
        const outcomes = await Promise.all(
            names.map((name) =>
                settle(async () => {
                    const { findings, focusPoints } = await Personas.review({
                        diff,
                        name,
                    });
                    Sidecar.write(slug, prNumber, name, findings);
                    return Comments.build({
                        author: name,
                        findings,
                        focusPoints,
                        knownFiles,
                    });
                })
            )
        );

        const comments: Comment[] = [];
        const skipped: string[] = [];
        for (const [index, outcome] of outcomes.entries()) {
            const name = names[index]!;
            if ("reason" in outcome) {
                this.failed = true;
                this.warn(`${name}: ${outcome.reason}`);
                continue;
            }
            comments.push(...outcome.comments);
            skipped.push(...outcome.skipped);
        }

        if (isEmpty(comments)) {
            throw new UserError(
                "Nothing to send: no persona produced a comment matching the loaded Hunk diff."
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

export default HunkReview;
