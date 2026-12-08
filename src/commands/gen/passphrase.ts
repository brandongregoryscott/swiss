import { Flags } from "@oclif/core";
import { GEN_FLAGS, GenCommand } from "../../topics/gen/command.js";
import { Generators } from "../../topics/gen/generators.js";

class GenPassphrase extends GenCommand {
    static override description = `Generate memorable random passphrases, like red_PANDA.jumpsLONGINGLY7.

Each word is picked at random from the EFF's list of 7,775 easy-to-type words, using a cryptographically secure generator. By default every word is lowercase, UPPERCASE or Titlecase at random and every gap has a random separator (_ . - or a digit), so a passphrase is longer to guess than its words alone. The strength in bits is printed to stderr: 64 is strong for most accounts, and 80 or more is overkill.`;

    static override examples = [
        "<%= config.bin %> <%= command.id %>",
        {
            command: "<%= config.bin %> <%= command.id %> -w 6 -d 2 -c",
            description: "Generate 6 words ending in 2 digits, and copy it",
        },
        {
            command: "<%= config.bin %> <%= command.id %> --case title -s -",
            description:
                "Generate a plain Correct-Horse-Battery-Staple style one",
        },
    ];

    static override flags = {
        ...GEN_FLAGS,
        case: Flags.option({
            default: "mixed" as const,
            description:
                "How each word is capitalized (mixed picks one of the others per word)",
            options: Generators.PASSPHRASE_CASES,
        })(),
        digits: Flags.integer({
            char: "d",
            default: 0,
            description: "How many random digits to add to the end",
            min: 0,
        }),
        separator: Flags.string({
            char: "s",
            default: "random",
            description:
                'What goes between words: any text, "" for nothing, or "random" for one of _ . - or 0-9 per gap',
        }),
        words: Flags.integer({
            char: "w",
            default: 4,
            description: "How many words each passphrase has",
            min: 1,
        }),
    };

    async run(): Promise<void> {
        const { flags } = await this.parse(GenPassphrase);
        const options = {
            case: flags.case,
            digits: flags.digits,
            separator: flags.separator,
            words: flags.words,
        };
        await this.generate(() => Generators.passphrase(options), flags);
        this.logToStderr(
            `${Math.round(Generators.passphraseEntropy(options))} bits of entropy`
        );
    }
}

export default GenPassphrase;
