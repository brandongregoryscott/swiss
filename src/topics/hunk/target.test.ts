import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgConfig } from "../../shared/config/org-config.js";
import type { PullRequestDetails } from "../../shared/git/github.js";
import { GitHub } from "../../shared/git/github.js";
import { ReviewTargets } from "./target.js";

const REPO = { host: "github.com", name: "app", owner: "acme" };

let base: string;
let clone: string;

beforeEach(() => {
    clone = realpathSync(mkdtempSync(path.join(tmpdir(), "swiss-hunk-")));
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    for (const role of ["AUTHOR", "COMMITTER"]) {
        vi.stubEnv(`GIT_${role}_NAME`, "Test");
        vi.stubEnv(`GIT_${role}_EMAIL`, "test@example.com");
    }
    git("init", "--quiet", "--initial-branch=main");
    git("remote", "add", "origin", "https://github.com/acme/app.git");
    base = commit("First");
    git("update-ref", "refs/remotes/origin/main", base);
    vi.spyOn(GitHub, "findPullRequest").mockResolvedValue(null);
    vi.spyOn(GitHub, "viewer").mockResolvedValue("ada");
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(clone, { force: true, recursive: true });
});

describe("ReviewTargets.resolve", () => {
    it("compares a branch without a pull request with where it split off", async () => {
        git("checkout", "--quiet", "-b", "fix/widget");
        const head = commit("Add widget");
        git("checkout", "--quiet", "main");
        git("update-ref", "refs/remotes/origin/main", commit("Later"));

        const result = await resolve("fix/widget");

        expect(result).toMatchObject({
            notice: null,
            repo: REPO,
            target: {
                branch: {
                    base: "origin/main",
                    baseSha: base,
                    branch: "fix/widget",
                    headSha: head,
                },
                kind: "branch",
            },
        });
        expect(result.target).toHaveProperty(
            "branch.log",
            expect.stringContaining("Add widget")
        );
    });

    it("uses the current branch by default, saying what isn't committed", async () => {
        commit("Not pushed");
        writeFileSync(path.join(clone, "new.ts"), "new\n");

        const { notice, target } = await resolve(undefined);

        expect(target).toMatchObject({
            branch: { baseSha: base, branch: "main" },
        });
        expect(notice).toContain("1 uncommitted file");
    });

    it("opens a branch's pull request, unless it's told to stay local", async () => {
        git("checkout", "--quiet", "-b", "widget");
        const head = commit("Not pushed");
        stubPullRequest(base);

        const remote = await resolve("widget");
        const local = await resolve("widget", true);

        expect(remote.target).toMatchObject({
            kind: "pullRequest",
            pullRequest: { number: 7 },
        });
        expect(remote.notice).toContain("--local");
        expect(local.target).toMatchObject({ branch: { headSha: head } });
        expect(GitHub.findPullRequest).toHaveBeenCalledOnce();
    });

    it("compares a stacked branch with the one below it", async () => {
        git("checkout", "--quiet", "-b", "below");
        const below = commit("Below");
        git("checkout", "--quiet", "-b", "above");
        const above = commit("Above");
        git("checkout", "--quiet", "below");
        commit("Below, later");

        const { target } = await resolve("above", false, "below");

        expect(target).toMatchObject({
            branch: { base: "below", baseSha: below, headSha: above },
        });
        expect(target).toHaveProperty(
            "branch.log",
            expect.not.stringContaining("Below")
        );
        expect(GitHub.findPullRequest).not.toHaveBeenCalled();
        await expect(resolve("above", false, "missing")).rejects.toThrow(
            "no branch or commit"
        );
    });

    it("finds a branch that's only on origin", async () => {
        git("checkout", "--quiet", "-b", "widget");
        const head = commit("Add widget");
        git("checkout", "--quiet", "main");
        git("update-ref", "refs/remotes/origin/widget", head);
        git("branch", "--quiet", "-D", "widget");

        expect((await resolve("widget")).target).toMatchObject({
            branch: { headSha: head },
        });
    });

    it("opens a pull request in a clone named by its directory", async () => {
        stubPullRequest(base);

        const result = await resolveNamed(path.basename(clone));

        expect(result).toMatchObject({
            repo: REPO,
            root: clone,
            target: { kind: "pullRequest", pullRequest: { number: 7 } },
        });
    });

    it("looks in the configured org for a repo that isn't cloned", async () => {
        stubPullRequest(base);

        const result = await resolveNamed("swiss-not-cloned");

        expect(result).toMatchObject({
            repo: {
                host: "git.acme.dev",
                name: "swiss-not-cloned",
                owner: "acme-org",
            },
            root: null,
        });
    });

    it("explains when a named repo has no clone or configured org", async () => {
        const result = resolve("swiss-not-cloned#7");

        await expect(result).rejects.toThrow("no clone of swiss-not-cloned");
    });

    it("explains when there's nothing to review", async () => {
        git("branch", "empty");

        await expect(resolve("empty")).rejects.toThrow("no commits");
        await expect(resolve("missing")).rejects.toThrow(
            "isn't a pull request or a branch"
        );
        await expect(resolve("missing", true)).rejects.toThrow("no branch");
    });
});

function commit(message: string): string {
    git("commit", "--quiet", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
}

function git(...args: string[]): string {
    return execFileSync("git", ["-C", clone, ...args], {
        encoding: "utf8",
    }).trim();
}

function resolve(
    text: string | undefined,
    isLocal = false,
    base: null | string = null
) {
    return ReviewTargets.resolve({
        base,
        cwd: clone,
        isLocal,
        org: null,
        text,
    });
}

function resolveNamed(name: string) {
    return ReviewTargets.resolve({
        base: null,
        cwd: tmpdir(),
        isLocal: false,
        org: {
            name: "acme-org",
            rootDir: path.dirname(clone),
            scmHost: "git.acme.dev",
        } as OrgConfig,
        text: `${name}#7`,
    });
}

function stubPullRequest(headSha: string) {
    vi.mocked(GitHub.findPullRequest).mockResolvedValue({
        number: 7,
    } as Awaited<ReturnType<typeof GitHub.findPullRequest>>);
    vi.spyOn(GitHub, "pullRequestDetails").mockResolvedValue({
        headSha,
        number: 7,
    } as PullRequestDetails);
}
