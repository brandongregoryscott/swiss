import type { Dirent } from "node:fs";
import {
    chunk,
    compact,
    flatten,
    groupBy,
    isEmpty,
    max,
    sortBy,
} from "lodash-es";
import { readdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { Concurrency } from "../../shared/concurrency.js";
import { nullIfMissing, settle } from "../../shared/errors.js";
import { Exec } from "../../shared/exec.js";
import { Files } from "../../shared/files.js";
import { Git } from "../../shared/git/git.js";

// Directories found in a git repo are only cleaned when they're ignored.
type CleanTarget = {
    path: string;
    // In bytes, as counted by du, so hard links are only counted once.
    size: number;
};

type RemoveOutcome =
    | { path: string; reason: string; status: "error" }
    | { path: string; status: "removed" };

// A directory with a matching name, and the root of the git repo it's in, if any.
type Candidate = { path: string; repo: null | string };

type FindOptions = {
    home?: string;
    unusedForDays?: number;
};

type Search = {
    candidates: Candidate[];
    home: string;
    reposOnly: boolean;
};

// Directories of installed dependencies and build output, which can be recreated.
const CLEAN_NAMES = [
    ".mypy_cache",
    ".next",
    ".nuxt",
    ".parcel-cache",
    ".pytest_cache",
    ".ruff_cache",
    ".svelte-kit",
    ".turbo",
    ".venv",
    "__pycache__",
    "build",
    "coverage",
    "dist",
    "node_modules",
    "out",
    "target",
];

const TEMP_FILE_NAMES = [
    ".DS_Store",
    ".eslintcache",
    "npm-debug.log",
    "yarn-error.log",
];

const HOME_SKIPPED = new Set([
    "Applications",
    "Library",
    "Movies",
    "Music",
    "OrbStack",
    "Pictures",
]);

const DAY_MS = 24 * 60 * 60 * 1000;

// Paths passed to each git check-ignore, to stay under the argument length limit.
const CHECK_IGNORE_BATCH = 200;
const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"];

class Cleanup {
    // How many directories are measured or deleted at once.
    static readonly CONCURRENCY = 8;

    static async diskUsage(dir: string): Promise<number> {
        // du exits 1 when it can't read some of the files, but still counts the rest.
        const output = await Exec.run("du", ["-sk", dir], { okExitCodes: [1] });
        const kilobytes = Number.parseInt(output, 10);
        return Number.isNaN(kilobytes) ? 0 : kilobytes * 1024;
    }

    // Directories and temp files under root to clean, sorted by path. Matching directories aren't
    // searched inside, and neither are .git directories or symlinks.
    static async find(
        root: string,
        options: FindOptions = {}
    ): Promise<string[]> {
        const { home = homedir(), unusedForDays = 0 } = options;
        const search: Search = {
            candidates: [],
            home,
            reposOnly: Files.isInside(root, home),
        };
        await walk(root, await Git.repoRoot(root), search);

        const kept = await Promise.all(
            Object.entries(
                groupBy(search.candidates, (candidate) => candidate.repo ?? "")
            ).map(async ([repo, group]) => {
                const paths = group.map((candidate) => candidate.path);
                const cleanable = isEmpty(repo)
                    ? paths
                    : await ignoredPaths(repo, paths);
                return unusedPaths(repo, cleanable, unusedForDays);
            })
        );
        return sortBy(flatten(kept));
    }

    // Sizes like 1.2 GB, with one decimal place below 10 of a unit.
    static formatSize(bytes: number): string {
        let size = bytes;
        let unit = 0;
        while (size >= 1000 && unit < SIZE_UNITS.length - 1) {
            size /= 1000;
            unit++;
        }
        const rounded =
            unit === 0 || size >= 10 ? Math.round(size) : size.toFixed(1);
        return `${rounded} ${SIZE_UNITS[unit]}`;
    }

    static isTempFile(file: string): boolean {
        return TEMP_FILE_NAMES.includes(path.basename(file));
    }

    static async measure(paths: string[]): Promise<CleanTarget[]> {
        return Promise.all(
            Concurrency.map(paths, Cleanup.CONCURRENCY, async (dir) => ({
                path: dir,
                size: await Cleanup.diskUsage(dir),
            }))
        );
    }

    // Deletes dir, recording a failure, like a permission error, instead of throwing it.
    static async remove(dir: string): Promise<RemoveOutcome> {
        const outcome = await settle(async () => {
            await rm(dir, { force: true, recursive: true });
            return { path: dir, status: "removed" as const };
        });
        return "path" in outcome ? outcome : { ...outcome, path: dir };
    }
}

async function walk(
    dir: string,
    repo: null | string,
    search: Search
): Promise<void> {
    let entries;
    try {
        entries = await readdir(dir, { withFileTypes: true });
    } catch {
        // Unreadable directories, like ones owned by another user, are skipped.
        return;
    }
    // A .git file rather than directory means a worktree or submodule, which is its own repo too.
    const currentRepo = entries.some((entry) => entry.name === ".git")
        ? dir
        : repo;
    await Promise.all(
        entries.map(async (entry) => {
            if (
                entry.name === ".git" ||
                (dir === search.home && isAppManaged(entry.name))
            ) {
                return;
            }
            const child = path.join(dir, entry.name);
            if (isCleanable(dir, entry)) {
                if (currentRepo != null || !search.reposOnly) {
                    search.candidates.push({ path: child, repo: currentRepo });
                }
                return;
            }
            if (entry.isDirectory()) {
                await walk(child, currentRepo, search);
            }
        })
    );
}

function isAppManaged(name: string): boolean {
    return name.startsWith(".") || HOME_SKIPPED.has(name);
}

function isCleanable(dir: string, entry: Dirent): boolean {
    if (entry.isFile()) {
        return TEMP_FILE_NAMES.includes(entry.name);
    }
    return (
        entry.isDirectory() &&
        (CLEAN_NAMES.includes(entry.name) ||
            (entry.name === "providers" && path.basename(dir) === ".terraform"))
    );
}

// The paths git ignores in repo. Directories with tracked files in them aren't ignored, so
// committed build output is left alone.
async function ignoredPaths(repo: string, paths: string[]): Promise<string[]> {
    const ignored = new Set<string>();
    for (const batch of chunk(paths, CHECK_IGNORE_BATCH)) {
        // check-ignore exits 1 when none of the paths are ignored.
        const output = await Git.runWith(
            repo,
            { okExitCodes: [1] },
            "check-ignore",
            "--",
            ...batch
        );
        for (const line of compact(output.split("\n"))) {
            ignored.add(line);
        }
    }
    return paths.filter((dir) => ignored.has(dir));
}

async function unusedPaths(
    repo: string,
    paths: string[],
    days: number
): Promise<string[]> {
    if (days === 0 || isEmpty(paths)) {
        return paths;
    }
    const cutoff = Date.now() - days * DAY_MS;
    if (!isEmpty(repo)) {
        const gitDir = await Git.run(repo, "rev-parse", "--absolute-git-dir");
        const used = await Promise.all(
            ["HEAD", "index", "logs/HEAD"].map((file) =>
                modifiedAt(path.join(gitDir, file))
            )
        );
        if (max(used)! > cutoff) {
            return [];
        }
    }
    const modified = await Promise.all(paths.map(modifiedAt));
    return paths.filter((_, index) => modified[index]! <= cutoff);
}

async function modifiedAt(file: string): Promise<number> {
    const stats = await stat(file).catch(nullIfMissing);
    return stats?.mtimeMs ?? 0;
}

export type { CleanTarget, RemoveOutcome };
export { CLEAN_NAMES, Cleanup, TEMP_FILE_NAMES };
