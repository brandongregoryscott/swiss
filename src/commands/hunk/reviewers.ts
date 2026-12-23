import type { Reviewer } from "../../topics/hunk/reviewers.js";
import { LIST_FLAGS, listHelp, SwissCommand } from "../../shared/command.js";
import { Editor } from "../../shared/editor.js";
import { Text } from "../../shared/text.js";
import { Reviewers } from "../../topics/hunk/reviewers.js";

class HunkReviewers extends SwissCommand {
    static override description = `List the reviewers \`<%= config.bin %> hunk\` can run on a pull request.

${listHelp("open it in VS Code")}

Each is a Markdown prompt called <name>.md in ~/reviewer-agents, or $SWISS_REVIEWER_AGENTS_DIR.`;

    static override examples = ["<%= config.bin %> <%= command.id %>"];

    static override flags = LIST_FLAGS;

    async run(): Promise<void> {
        const { flags } = await this.parse(HunkReviewers);
        const reviewers = await Reviewers.list();

        await this.listItems<Reviewer>({
            action: "open it in VS Code",
            choice: (reviewer) => ({
                hint: reviewer.description,
                label: reviewer.name,
            }),
            columns: ["NAME", "DESCRIPTION", "PATH"],
            empty: `No reviewers in ${Text.displayPath(Reviewers.directory())}`,
            items: reviewers,
            noun: ["reviewer", "reviewers"],
            async open(reviewer) {
                await Editor.open(reviewer.path);
                return `Opened ${Text.displayPath(reviewer.path)}`;
            },
            row: (reviewer) => [
                reviewer.name,
                reviewer.description,
                Text.displayPath(reviewer.path),
            ],
            table: flags.table,
            title: "Reviewers",
            verb: "Opened",
        });
    }
}

export default HunkReviewers;
