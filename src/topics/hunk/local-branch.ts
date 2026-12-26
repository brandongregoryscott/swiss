import { compact, isEmpty } from "lodash-es";
import { UserError } from "../../shared/errors.js";
import { Git } from "../../shared/git/git.js";

type LocalBranch = {
    // What it's compared with, like origin/main.
    base: string;
    // Where it split from base, which is what the diff starts from.
    baseSha: string;
    branch: string;
    // Files with uncommitted changes where it's checked out. They aren't in the diff.
    changedFiles: number;
    headSha: string;
    // The commit messages, newest first.
    log: string;
};

// Branches reviewed from a clone, without a pull request.
class LocalBranches {
    // Null when the clone has no such branch. Compared with origin's default branch unless it's
    // given another base, like the branch below it in a stack.
    static async find(
        clone: string,
        branch: string,
        from: null | string = null
    ): Promise<LocalBranch | null> {
        const headSha =
            (await LocalBranches.head(clone, branch)) ??
            (await shaOf(clone, `refs/remotes/origin/${branch}`));
        if (headSha == null) {
            return null;
        }
        const base =
            from == null
                ? await defaultBase(clone)
                : await namedBase(clone, from);
        const baseSha = await Git.mergeBase(clone, base, headSha);
        if (baseSha == null) {
            throw new UserError(`${branch} shares no history with ${base}`);
        }
        if (baseSha === headSha) {
            throw new UserError(
                `${branch} has no commits that aren't on ${base}, so there's nothing to review`
            );
        }
        const worktree = (await Git.listWorktrees(clone)).find(
            (candidate) =>
                candidate.branch === `refs/heads/${branch}` &&
                !candidate.prunable
        );
        return {
            base,
            baseSha,
            branch,
            changedFiles:
                worktree == null ? 0 : await Git.changedFiles(worktree.path),
            headSha,
            log: await Git.run(
                clone,
                "log",
                "--format=%h %s%n%b",
                `${baseSha}..${headSha}`
            ),
        };
    }

    // The commit the clone's own copy of a branch is on.
    static head(clone: string, branch: string): Promise<null | string> {
        return shaOf(clone, `refs/heads/${branch}`);
    }
}

// Prefers origin's copy, so commits on a local main that aren't pushed can be reviewed too.
async function defaultBase(clone: string): Promise<string> {
    const originHead = await Git.runWith(
        clone,
        { okExitCodes: [1] },
        "symbolic-ref",
        "--quiet",
        "--short",
        "refs/remotes/origin/HEAD"
    );
    const candidates = compact([
        originHead,
        "origin/main",
        "origin/master",
        "main",
        "master",
    ]);
    for (const candidate of candidates) {
        if ((await shaOf(clone, candidate)) != null) {
            return candidate;
        }
    }
    throw new UserError(
        "This clone has no main or master branch, and origin doesn't name a default"
    );
}

async function namedBase(clone: string, name: string): Promise<string> {
    if ((await LocalBranches.head(clone, name)) != null) {
        return name;
    }
    for (const candidate of [`origin/${name}`, name]) {
        if ((await shaOf(clone, candidate)) != null) {
            return candidate;
        }
    }
    throw new UserError(`There's no branch or commit called ${name} here`);
}

async function shaOf(clone: string, ref: string): Promise<null | string> {
    const sha = await Git.runWith(
        clone,
        { okExitCodes: [1] },
        "rev-parse",
        "--verify",
        "--quiet",
        `${ref}^{commit}`
    );
    return isEmpty(sha) ? null : sha;
}

export type { LocalBranch };
export { LocalBranches };
