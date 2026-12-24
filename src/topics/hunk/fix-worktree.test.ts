import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewedPullRequest } from "./review-store.js";
import { FixWorktrees } from "./fix-worktree.js";

let clone: string;
let origin: string;
let root: string;
let workDir: string;

beforeEach(() => {
    workDir = realpathSync(mkdtempSync(path.join(tmpdir(), "swiss-hunk-")));
    const gitConfig = path.join(workDir, "gitconfig");
    writeFileSync(
        gitConfig,
        "[user]\n\tname = Test\n\temail = test@example.com\n"
    );
    vi.stubEnv("GIT_CONFIG_GLOBAL", gitConfig);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    clone = path.join(workDir, "app");
    origin = path.join(workDir, "origin");
    root = path.join(workDir, "worktrees");
    git(workDir, "init", "--quiet", "--initial-branch=main", origin);
    commit(origin, "First");
    git(workDir, "clone", "--quiet", origin, clone);
    git(origin, "checkout", "--quiet", "-b", "fix/widget");
});

afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(workDir, { force: true, recursive: true });
});

describe("FixWorktrees", () => {
    it("fetches a branch the clone doesn't have into a new worktree", async () => {
        const reviewed = pullRequest(commit(origin, "Reviewed"));

        const worktree = await FixWorktrees.find(reviewed, clone, root);
        await FixWorktrees.create(reviewed, worktree, clone);

        expect(worktree).toMatchObject({
            directory: path.join(root, "app-fix-widget"),
            isNew: true,
        });
        expect(git(worktree.directory, "rev-parse", "HEAD")).toBe(
            reviewed.headSha
        );
        expect(
            git(worktree.directory, "rev-parse", "--abbrev-ref", "@{upstream}")
        ).toBe("origin/fix/widget");
        expect(await FixWorktrees.find(reviewed, clone, root)).toMatchObject({
            directory: worktree.directory,
            isNew: false,
        });
    });

    it("brings a local branch that's behind up to date", async () => {
        git(clone, "fetch", "--quiet", "origin", "fix/widget:fix/widget");
        const reviewed = pullRequest(commit(origin, "Reviewed"));

        const worktree = await FixWorktrees.find(reviewed, clone, root);
        await FixWorktrees.create(reviewed, worktree, clone);

        expect(git(worktree.directory, "rev-parse", "HEAD")).toBe(
            reviewed.headSha
        );
    });

    it("refuses when the local branch has commits GitHub's doesn't", async () => {
        git(clone, "checkout", "--quiet", "-b", "fix/widget");
        const local = commit(clone, "Local");
        git(clone, "checkout", "--quiet", "main");
        const reviewed = pullRequest(commit(origin, "Reviewed"));
        const worktree = await FixWorktrees.find(reviewed, clone, root);

        await expect(
            FixWorktrees.create(reviewed, worktree, clone)
        ).rejects.toThrow();

        expect(git(clone, "rev-parse", "fix/widget")).toBe(local);
    });

    it("uses the checkout that has the branch, counting its changes", async () => {
        const reviewed = pullRequest(commit(origin, "Reviewed"));
        git(clone, "fetch", "--quiet", "origin", "fix/widget:fix/widget");
        git(clone, "checkout", "--quiet", "fix/widget");
        commit(clone, "Not pushed yet");
        writeFileSync(path.join(clone, "new.ts"), "new\n");

        expect(await FixWorktrees.find(reviewed, clone, root)).toEqual({
            branch: "fix/widget",
            changedFiles: 1,
            directory: clone,
            isNew: false,
        });
    });

    it("won't use a checkout without the commits you reviewed", async () => {
        git(clone, "fetch", "--quiet", "origin", "fix/widget:fix/widget");
        git(clone, "checkout", "--quiet", "fix/widget");
        const reviewed = pullRequest(commit(origin, "Reviewed"));

        await expect(FixWorktrees.find(reviewed, clone, root)).rejects.toThrow(
            "Pull there"
        );
    });

    it("refuses a pull request from a fork", async () => {
        await expect(
            FixWorktrees.findClone({ ...pullRequest("abc"), isFork: true })
        ).rejects.toThrow("fork");
    });
});

function commit(directory: string, message: string): string {
    git(directory, "commit", "--quiet", "--allow-empty", "-m", message);
    return git(directory, "rev-parse", "HEAD");
}

function git(directory: string, ...args: string[]): string {
    return execFileSync("git", ["-C", directory, ...args], {
        encoding: "utf8",
    }).trim();
}

function pullRequest(headSha: string): ReviewedPullRequest {
    return {
        branch: "fix/widget",
        clones: [clone],
        headSha,
        isFork: false,
        isYours: true,
        number: 7,
        repo: { host: "github.com", name: "app", owner: "acme" },
        title: "Add widgets",
    };
}
