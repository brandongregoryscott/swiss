import { isEmpty } from "lodash-es";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { ReviewedPullRequest } from "./review-store.js";
import { UserError } from "../../shared/errors.js";
import { Git } from "../../shared/git/git.js";
import { Checkout } from "./checkout.js";

type FixWorktree = {
    branch: string;
    changedFiles: number;
    directory: string;
    isNew: boolean;
};

const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

// The checkout of a pull request's branch where an agent fixes its notes. Unlike the checkout
// reviewers read, it's yours to keep: swiss never deletes it.
class FixWorktrees {
    static async create(
        pullRequest: ReviewedPullRequest,
        worktree: FixWorktree,
        clone: string
    ): Promise<void> {
        const { branch, headSha } = pullRequest;
        // Only creates the branch or fast-forwards it. Git refuses anything that would lose commits.
        if (!(await contains(clone, `refs/heads/${branch}`, headSha))) {
            await Git.run(
                clone,
                "fetch",
                "--quiet",
                "--no-tags",
                "origin",
                `refs/heads/${branch}:refs/heads/${branch}`,
                `refs/heads/${branch}:refs/remotes/origin/${branch}`
            );
            // So git push works from the worktree.
            await Git.run(
                clone,
                "branch",
                "--quiet",
                `--set-upstream-to=origin/${branch}`,
                branch
            );
        }
        if (!(await contains(clone, `refs/heads/${branch}`, headSha))) {
            throw new UserError(
                `${branch} on GitHub no longer has the commit you reviewed. Quit and open the review again`
            );
        }
        await mkdir(path.dirname(worktree.directory), { recursive: true });
        await Git.run(
            clone,
            ...NO_HOOKS,
            "worktree",
            "add",
            "--quiet",
            worktree.directory,
            branch
        );
    }

    // Where the pull request's branch is checked out, or where create would put it.
    static async find(
        pullRequest: ReviewedPullRequest,
        clone: string,
        root: string
    ): Promise<FixWorktree> {
        const { branch, headSha, repo } = pullRequest;
        const worktrees = await Git.listWorktrees(clone);
        const existing = worktrees.find(
            (worktree) =>
                worktree.branch === `refs/heads/${branch}` && !worktree.prunable
        );
        if (existing == null) {
            return {
                branch,
                changedFiles: 0,
                directory: path.join(
                    root,
                    `${repo.name}-${branch.replace(/[^\w.-]+/g, "-")}`
                ),
                isNew: true,
            };
        }
        if (!(await contains(existing.path, "HEAD", headSha))) {
            throw new UserError(
                `${existing.path} has ${branch} checked out without the commits you reviewed. Pull there, then try again`
            );
        }
        return {
            branch,
            changedFiles: await Git.changedFiles(existing.path),
            directory: existing.path,
            isNew: false,
        };
    }

    static async findClone(pullRequest: ReviewedPullRequest): Promise<string> {
        const { clones, isFork, repo } = pullRequest;
        if (isFork) {
            throw new UserError(
                "This pull request is from a fork, so fixes couldn't be pushed to it"
            );
        }
        const clone = await Checkout.findClone(clones, repo);
        if (clone == null) {
            throw new UserError(
                `There's no clone of ${repo.owner}/${repo.name} to fix it in. Run swiss hunk from inside one`
            );
        }
        return clone;
    }
}

async function contains(
    directory: string,
    ref: string,
    sha: string
): Promise<boolean> {
    const hasBoth =
        (await Git.refExists(directory, `${ref}^{commit}`)) &&
        (await Git.refExists(directory, `${sha}^{commit}`));
    return (
        hasBoth &&
        isEmpty(await Git.run(directory, "rev-list", "-n", "1", sha, `^${ref}`))
    );
}

export type { FixWorktree };
export { FixWorktrees };
