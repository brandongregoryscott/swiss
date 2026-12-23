import type { Persona } from "../../topics/hunk/personas.js";
import { LIST_FLAGS, listHelp, SwissCommand } from "../../shared/command.js";
import { Editor } from "../../shared/editor.js";
import { Text } from "../../shared/text.js";
import { Personas } from "../../topics/hunk/personas.js";

class HunkPersonas extends SwissCommand {
    static override description = `List the persona reviewers registered in ~/reviewer-agents (or $SWISS_REVIEWER_AGENTS_DIR).

${listHelp("open it in VS Code")}

Each is a markdown checklist named <persona>.md; \`<%= config.bin %> hunk review\` runs every one registered unless told which to run with --persona.`;

    static override examples = ["<%= config.bin %> <%= command.id %>"];

    static override flags = LIST_FLAGS;

    async run(): Promise<void> {
        const { flags } = await this.parse(HunkPersonas);
        const personas = await Personas.list();

        await this.listItems<Persona>({
            action: "open it in VS Code",
            choice: (persona) => ({
                hint: Text.displayPath(persona.path),
                label: persona.name,
            }),
            columns: ["NAME", "PATH"],
            empty: `No personas registered in ${Text.displayPath(Personas.directory())}`,
            items: personas,
            noun: ["persona", "personas"],
            async open(persona) {
                await Editor.open(persona.path);
                return `Opened ${Text.displayPath(persona.path)}`;
            },
            row: (persona) => [persona.name, Text.displayPath(persona.path)],
            table: flags.table,
            title: "Persona reviewers",
            verb: "Opened",
        });
    }
}

export default HunkPersonas;
