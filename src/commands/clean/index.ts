import { Args, Flags } from "@oclif/core";
import { compact, isEmpty, partition, sumBy } from "lodash-es";
import { realpath } from "node:fs/promises";
import path from "node:path";
import type { ToolCache } from "../../topics/clean/caches.js";
import type { CleanTarget } from "../../topics/clean/clean.js";
import { SwissCommand } from "../../shared/command.js";
import { Concurrency } from "../../shared/concurrency.js";
import { Files } from "../../shared/files.js";
import { Text } from "../../shared/text.js";
import { ToolCaches } from "../../topics/clean/caches.js";
import {
    CLEAN_NAMES,
    Cleanup,
    TEMP_FILE_NAMES,
} from "../../topics/clean/clean.js";

class Clean extends SwissCommand {
    static override args = {
        dir: Args.string({
            default: ".",
            description: "Directory to clean",
        }),
    };

    static override cancelled = "Nothing deleted";

    static override description = `Delete dependencies, build output and temp files anywhere under a directory, and optionally your package managers' caches.

These directories are cleaned: ${CLEAN_NAMES.join(", ")}, and the providers in .terraform. So are these files: ${TEMP_FILE_NAMES.join(", ")}. What's found is listed with its size, and nothing is deleted until you confirm. Directories inside them aren't searched, and neither are .git directories or symlinked directories.

In a git repo, only what git ignores is deleted, so a committed dist or build directory is left alone. Outside a git repo, everything with one of those names is deleted, unless you're cleaning your home directory or one above it: then only git repos are cleaned, and hidden directories, Library, Applications, Movies, Music, OrbStack and Pictures in your home directory are skipped, since apps keep their own files there.

--unused-for leaves alone repos you've used recently, going by their last commit, checkout or staged change, and anything modified since.

--caches also empties the caches of the tools you have installed, using each tool's own command: ${ToolCaches.NAMES.join(", ")}. They're downloaded or built again when needed. Homebrew's also removes old versions of what you have installed.

--yes is required when there's no terminal to confirm in.`;

    static override examples = [
        "<%= config.bin %> <%= command.id %>",
        {
            command: "<%= config.bin %> <%= command.id %> ~/code --dry-run",
            description:
                "See what would be deleted across every project in ~/code",
        },
        {
            command:
                "<%= config.bin %> <%= command.id %> ~ --unused-for 14 --caches",
            description:
                "Clean every repo in your home directory you haven't used for two weeks, and package manager caches",
        },
        {
            command: "<%= config.bin %> <%= command.id %> --yes",
            description: "Delete without asking",
        },
    ];

    static override flags = {
        caches: Flags.boolean({
            description: "Also empty package manager caches",
        }),
        "dry-run": Flags.boolean({
            description: "List what would be deleted without deleting anything",
        }),
        "unused-for": Flags.integer({
            default: 0,
            description: "Only clean repos you haven't used for this many days",
            helpValue: "<days>",
            min: 0,
        }),
        yes: Flags.boolean({
            char: "y",
            description: "Delete without asking first",
        }),
    };

    async run(): Promise<void> {
        const { args, flags } = await this.parse(Clean);
        const consent = this.terminal.consent(
            flags.yes || flags["dry-run"],
            "delete",
            "or --dry-run to only list"
        );

        // Resolved through symlinks, like macOS's /tmp, since git reports the real path of repos.
        const root = await realpath(path.resolve(args.dir)).catch(() =>
            path.resolve(args.dir)
        );
        await Files.requireDirectory(root);

        const progress = this.terminal.spinner();
        progress.start(`Searching ${Text.displayPath(root)}`);
        const [targets, caches] = await Promise.all([
            Cleanup.find(root, { unusedForDays: flags["unused-for"] }).then(
                (paths) => Cleanup.measure(paths)
            ),
            flags.caches ? ToolCaches.find() : [],
        ]);
        progress.clear();

        if (isEmpty(targets) && isEmpty(caches)) {
            this.log(`Nothing to clean in ${Text.displayPath(root)}`);
            return;
        }

        const [files, directories] = partition(targets, (target) =>
            Cleanup.isTempFile(target.path)
        );
        this.#list(root, directories, files, caches);

        const parts = compact([
            !isEmpty(directories) &&
                Text.pluralize(directories.length, "directory", "directories"),
            !isEmpty(files) && Text.pluralize(files.length, "temp file"),
            !isEmpty(caches) && Text.pluralize(caches.length, "cache"),
        ]);
        const summary = `${parts.join(", ")} (${Cleanup.formatSize(sumBy(targets, "size") + sumBy(caches, "size"))})`;
        if (flags["dry-run"]) {
            this.log(`\nWould delete ${summary}`);
            return;
        }

        await consent.confirm(`Delete ${summary}?`);
        await this.#remove(root, targets, caches);
    }

    #list(
        root: string,
        directories: CleanTarget[],
        files: CleanTarget[],
        caches: ToolCache[]
    ): void {
        if (!isEmpty(directories) || !isEmpty(files)) {
            this.table(
                [
                    ["SIZE", "PATH"],
                    ...directories.map((target) => [
                        Cleanup.formatSize(target.size),
                        path.relative(root, target.path),
                    ]),
                    ...(isEmpty(files)
                        ? []
                        : [
                              [
                                  Cleanup.formatSize(sumBy(files, "size")),
                                  Text.pluralize(files.length, "temp file"),
                              ],
                          ]),
                ],
                { fit: false }
            );
        }
        if (!isEmpty(caches)) {
            this.table(
                [
                    ["SIZE", "CACHE", "COMMAND"],
                    ...caches.map((cache) => [
                        Cleanup.formatSize(cache.size),
                        cache.name,
                        cache.command.join(" "),
                    ]),
                ],
                { fit: false }
            );
        }
    }

    async #remove(
        root: string,
        targets: CleanTarget[],
        caches: ToolCache[]
    ): Promise<void> {
        let freed = 0;
        let done = 0;
        const errors: Array<{ name: string; reason: string }> = [];
        const progress = this.terminal.spinner({ indicator: "timer" });
        const deleting = (): string =>
            `Deleting ${done} of ${targets.length}, ${Cleanup.formatSize(freed)} freed`;
        progress.start(deleting());
        try {
            await Concurrency.inOrder(
                targets,
                Cleanup.CONCURRENCY,
                (target) => Cleanup.remove(target.path),
                (outcome, target) => {
                    done++;
                    if (outcome.status === "error") {
                        errors.push({
                            name: path.relative(root, outcome.path),
                            reason: outcome.reason,
                        });
                    } else {
                        freed += target.size;
                    }
                    progress.message(deleting());
                }
            );
            for (const cache of caches) {
                progress.message(
                    `Emptying ${cache.name} cache, ${Cleanup.formatSize(cache.size)}`
                );
                const outcome = await ToolCaches.clean(cache);
                if (outcome.status === "error") {
                    errors.push(outcome);
                } else {
                    freed += outcome.freed;
                }
            }
        } finally {
            progress.clear();
        }
        for (const { name, reason } of errors) {
            this.log(`${name}  ${this.style("red", `error: ${reason}`)}`);
        }
        const failures = errors.length;
        this.failed = failures > 0;
        this.log(
            failures === 0
                ? this.style("green", `Freed ${Cleanup.formatSize(freed)}`)
                : this.style(
                      "yellow",
                      `Freed ${Cleanup.formatSize(freed)}, but couldn't delete ${Text.pluralize(failures, "item")}`
                  )
        );
    }
}

export default Clean;
