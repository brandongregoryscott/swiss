import { Args } from "@oclif/core";
import path from "node:path";
import { SwissCommand } from "../../shared/command.js";
import { Editor } from "../../shared/editor.js";
import { Files } from "../../shared/files.js";
import { Text } from "../../shared/text.js";

class Open extends SwissCommand {
    static override args = {
        path: Args.string({
            description: "File or directory to open",
            required: true,
        }),
    };

    static override description = `Open a file, or a directory as a window, in VS Code.`;

    static override examples = [
        "<%= config.bin %> <%= command.id %> ~/.zshrc",
        {
            command: "<%= config.bin %> <%= command.id %> .",
            description: "Open the current directory as a VS Code window",
        },
    ];

    async run(): Promise<void> {
        const { args } = await this.parse(Open);
        const file = path.resolve(Files.expandHome(args.path));

        if (!(await Files.exists(file))) {
            this.error(`${Text.displayPath(file)} doesn't exist`);
        }
        await Editor.open(file);
        this.log(`Opened ${Text.displayPath(file)}`);
    }
}

export default Open;
