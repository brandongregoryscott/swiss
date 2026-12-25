import { compact, sortBy } from "lodash-es";
import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import type { OrgConfig } from "../../shared/config/org-config.js";
import { OrgConfigSection } from "../../shared/config/org-config.js";
import { Git } from "../../shared/git/git.js";

// A repo cloned under the root directory, or one to be cloned there.
type LocalRepo = { name: string };

class LocalRepos {
    // Every clone with an origin remote directly inside rootDir, whoever owns it, sorted by name.
    // Ignored ones are left out, as are hidden directories, which are usually tools' own checkouts,
    // like ~/.nvm, and linked worktrees, which come with their main clone.
    static async list(config: OrgConfig): Promise<LocalRepo[]> {
        const entries = await readdir(config.rootDir, { withFileTypes: true });
        const names = entries
            .filter(
                (entry) =>
                    entry.isDirectory() &&
                    !entry.name.startsWith(".") &&
                    !OrgConfigSection.matches(entry.name, config.ignore)
            )
            .map((entry) => entry.name);
        const clones = await Promise.all(
            names.map(async (name) =>
                (await isClone(path.join(config.rootDir, name)))
                    ? { name }
                    : null
            )
        );
        return sortBy(compact(clones), (repo) => repo.name.toLowerCase());
    }
}

async function isClone(dir: string): Promise<boolean> {
    // A linked worktree's .git is a file. Directories that can't be read aren't ours to sync.
    const isRepo = await lstat(path.join(dir, ".git")).then(
        (stats) => stats.isDirectory(),
        () => false
    );
    return isRepo && (await Git.hasOrigin(dir));
}

export type { LocalRepo };
export { LocalRepos };
