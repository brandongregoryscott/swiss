import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { GitHubRepo } from "../../shared/git/github.js";
import { isExternalFailure, nullIfMissing } from "../../shared/errors.js";
import { Exec } from "../../shared/exec.js";
import { Git, GIT_ENV } from "../../shared/git/git.js";

type CheckoutOptions = {
    cacheDir: string;
    clones: string[];
    repo: GitHubRepo;
    sha: string;
    signal: AbortSignal;
};

const CHECKOUT_ENV = { ...GIT_ENV, GIT_LFS_SKIP_SMUDGE: "1" };
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

class Checkout {
    readonly directory: string;

    constructor(directory: string) {
        this.directory = directory;
    }

    static async create(options: CheckoutOptions): Promise<Checkout> {
        const { cacheDir, repo, sha, signal } = options;
        const root = checkoutsDirectory(cacheDir);
        await mkdir(root, { recursive: true });
        const checkout = new Checkout(
            path.join(root, `${repo.name}-${process.pid}`)
        );
        const clone = await Checkout.findClone(options.clones, repo);
        const run = (command: string, args: string[]) =>
            Exec.run(command, args, {
                env: { ...CHECKOUT_ENV, GH_HOST: repo.host },
                signal,
            });
        try {
            if (clone == null) {
                await run("gh", [
                    "repo",
                    "clone",
                    `${repo.owner}/${repo.name}`,
                    checkout.directory,
                    "--",
                    "--depth",
                    "1",
                    "--no-checkout",
                    "--quiet",
                ]);
                await run("git", [
                    "-C",
                    checkout.directory,
                    "fetch",
                    "--quiet",
                    "--depth",
                    "1",
                    "origin",
                    sha,
                ]);
                await run("git", [
                    "-C",
                    checkout.directory,
                    ...NO_HOOKS,
                    "checkout",
                    "--quiet",
                    "--detach",
                    sha,
                ]);
            } else {
                if (!(await Git.refExists(clone, `${sha}^{commit}`))) {
                    await run("git", [
                        "-C",
                        clone,
                        "fetch",
                        "--quiet",
                        "--no-tags",
                        "--no-write-fetch-head",
                        "origin",
                        sha,
                    ]);
                }
                await run("git", [
                    "-C",
                    clone,
                    ...NO_HOOKS,
                    "worktree",
                    "add",
                    "--quiet",
                    "--detach",
                    checkout.directory,
                    sha,
                ]);
            }
        } catch (error) {
            await checkout.remove();
            throw error;
        }
        return checkout;
    }

    // The first of these directories that's a clone of repo.
    static async findClone(
        clones: string[],
        repo: GitHubRepo
    ): Promise<null | string> {
        for (const clone of clones) {
            const isClone = await Git.checkClone(clone, repo.owner, repo.name)
                .then((reason) => reason == null)
                .catch(nullIfFailed);
            if (isClone === true) {
                const origin = await Git.originRepo(clone);
                if (origin?.host === repo.host) {
                    return clone;
                }
            }
        }
        return null;
    }

    static async sweep(cacheDir: string): Promise<void> {
        const root = checkoutsDirectory(cacheDir);
        const names = (await readdir(root).catch(nullIfMissing)) ?? [];
        for (const name of names) {
            const pid = Number(/-(\d+)$/.exec(name)?.[1]);
            if (!isRunning(pid)) {
                await new Checkout(path.join(root, name)).remove();
            }
        }
    }

    async remove(): Promise<void> {
        const output = await Git.run(
            this.directory,
            "rev-parse",
            "--path-format=absolute",
            "--git-dir",
            "--git-common-dir"
        ).catch(nullIfFailed);
        const [gitDir, commonDir] = output?.split("\n") ?? [];
        if (commonDir != null && gitDir !== commonDir) {
            await Exec.run("git", [
                `--git-dir=${commonDir}`,
                "worktree",
                "remove",
                "--force",
                this.directory,
            ]).catch(nullIfFailed);
        }
        await rm(this.directory, { force: true, recursive: true });
    }
}

function checkoutsDirectory(cacheDir: string): string {
    return path.join(cacheDir, "hunk-checkouts");
}

function isRunning(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

function nullIfFailed(error: unknown): null {
    if (isExternalFailure(error)) {
        return null;
    }
    throw error;
}

export { Checkout };
