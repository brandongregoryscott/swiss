import { execFileSync } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";
import { Checkout } from "./checkout.js";

const REPO = { host: "github.com", name: "app", owner: "acme" };

let cacheDir: string;
let clone: string;
let sha: string;
let workDir: string;

beforeAll(() => {
    const gitConfigDir = mkdtempSync(path.join(tmpdir(), "swiss-gitconfig-"));
    const gitConfig = path.join(gitConfigDir, "gitconfig");
    writeFileSync(gitConfig, "");
    vi.stubEnv("GIT_CONFIG_GLOBAL", gitConfig);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    vi.stubEnv("GIT_AUTHOR_NAME", "Test");
    vi.stubEnv("GIT_AUTHOR_EMAIL", "test@example.com");
    vi.stubEnv("GIT_COMMITTER_NAME", "Test");
    vi.stubEnv("GIT_COMMITTER_EMAIL", "test@example.com");
});

afterAll(() => {
    vi.unstubAllEnvs();
});

beforeEach(() => {
    workDir = realpathSync(mkdtempSync(path.join(tmpdir(), "swiss-hunk-")));
    cacheDir = path.join(workDir, "cache");
    clone = path.join(workDir, "app");
    mkdirSync(clone);
    git("init", "--quiet", "--initial-branch=main");
    git("remote", "add", "origin", "git@github.com:acme/app.git");
    writeFileSync(path.join(clone, "app.ts"), "reviewed\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "Reviewed");
    sha = git("rev-parse", "HEAD");
    writeFileSync(path.join(clone, "app.ts"), "later\n");
    git("commit", "--quiet", "-am", "Later");
});

afterEach(() => {
    rmSync(workDir, { force: true, recursive: true });
});

describe("Checkout.create", () => {
    it("checks out the commit without changing the clone, and removes every trace", async () => {
        const checkout = await create();
        const text = readFileSync(
            path.join(checkout.directory, "app.ts"),
            "utf8"
        );
        const branches = git("branch", "--format=%(refname:short)");

        await checkout.remove();

        expect(text).toBe("reviewed\n");
        expect(branches).toBe("main");
        expect(git("status", "--porcelain")).toBe("");
        expect(existsSync(checkout.directory)).toBe(false);
        expect(worktrees()).toBe(1);
    });

    it("runs none of the clone's hooks", async () => {
        const hook = path.join(clone, ".git/hooks/post-checkout");
        mkdirSync(path.dirname(hook), { recursive: true });
        writeFileSync(hook, `#!/bin/sh\ntouch "${workDir}/hooked"\n`, {
            mode: 0o755,
        });

        await create();

        expect(existsSync(path.join(workDir, "hooked"))).toBe(false);
    });
});

describe("Checkout.sweep", () => {
    it("removes checkouts left by a swiss that isn't running and keeps the rest", async () => {
        const { directory } = await create();
        const left = path.join(path.dirname(directory), "other-999999999");
        git("worktree", "move", directory, left);
        const running = await create();

        await Checkout.sweep(cacheDir);

        expect(readdirSync(path.dirname(directory))).toEqual([
            path.basename(running.directory),
        ]);
        expect(worktrees()).toBe(2);
    });

    it("removes a checkout whose clone is gone", async () => {
        const { directory } = await create();
        const left = path.join(path.dirname(directory), "app-999999999");
        renameSync(directory, left);
        rmSync(clone, { force: true, recursive: true });

        await Checkout.sweep(cacheDir);

        expect(existsSync(left)).toBe(false);
    });

    it("does nothing before the first checkout", async () => {
        const result = Checkout.sweep(cacheDir);

        await expect(result).resolves.toBeUndefined();
    });
});

function create(): Promise<Checkout> {
    return Checkout.create({
        cacheDir,
        clones: [clone],
        repo: REPO,
        sha,
        signal: new AbortController().signal,
    });
}

function git(...args: string[]): string {
    return execFileSync("git", ["-C", clone, ...args], {
        encoding: "utf8",
    }).trim();
}

function worktrees(): number {
    return git("worktree", "list").split("\n").length;
}
