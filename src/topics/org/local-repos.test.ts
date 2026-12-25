import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { OrgConfig } from "../../shared/config/org-config.js";
import { OrgConfigSection } from "../../shared/config/org-config.js";
import { LocalRepos } from "./local-repos.js";

let rootDir: string;
let config: OrgConfig;

beforeEach(() => {
    rootDir = mkdtempSync(path.join(tmpdir(), "swiss-local-"));
    config = {
        ...OrgConfigSection.DEFAULTS,
        ignore: ["skip-*"],
        name: "acme",
        rootDir,
    };
});

afterEach(() => {
    rmSync(rootDir, { force: true, recursive: true });
});

describe("LocalRepos.list", () => {
    it("lists clones with an origin, sorted, whoever owns them", async () => {
        createRepo("widget", "git@github.com:acme/widget.git");
        createRepo("Gadget", "https://github.com/ada/gadget.git");
        createRepo("no-origin");
        createRepo("skip-me", "git@github.com:acme/skip-me.git");
        createRepo(".nvm", "https://github.com/nvm-sh/nvm.git");
        mkdirSync(path.join(rootDir, "plain"));
        mkdirSync(path.join(rootDir, "linked"));
        writeFileSync(path.join(rootDir, "linked", ".git"), "gitdir: x");
        writeFileSync(path.join(rootDir, "file"), "");

        const repos = await LocalRepos.list(config);

        expect(repos).toEqual([{ name: "Gadget" }, { name: "widget" }]);
    });
});

function createRepo(name: string, origin?: string): void {
    const dir = path.join(rootDir, name);
    execFileSync("git", ["init", "--quiet", dir]);
    if (origin != null) {
        execFileSync("git", ["-C", dir, "remote", "add", "origin", origin]);
    }
}
