import { Config } from "@oclif/core";
import { first } from "lodash-es";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PullRequestDetails } from "../../shared/git/github.js";
import { GitHub } from "../../shared/git/github.js";
import { ScriptedPrompts } from "../../shared/scripted-prompts.js";
import { ReviewStore } from "../../topics/hunk/review-store.js";
import { Review } from "../../topics/hunk/review.js";
import { ReviewerRun } from "../../topics/hunk/reviewer-run.js";
import Hunk from "./index.js";

const PULL_REQUEST = "https://github.com/acme/app/pull/7";

let directory: string;

beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "swiss-hunk-"));
    vi.stubEnv("SWISS_CACHE_DIR", path.join(directory, "cache"));
    vi.stubEnv("SWISS_CONFIG_DIR", path.join(directory, "config"));
    vi.stubEnv("SWISS_DATA_DIR", path.join(directory, "data"));
    vi.stubEnv("SWISS_REVIEWER_AGENTS_DIR", directory);
    for (const name of ["security", "style"]) {
        writeFileSync(
            path.join(directory, `${name}.md`),
            `---\ndescription: Checks ${name}\n---\n\nCheck it.\n`
        );
    }
    vi.spyOn(GitHub, "pullRequestDetails").mockResolvedValue({
        headSha: "abc123",
        number: 7,
    } as PullRequestDetails);
    vi.spyOn(GitHub, "viewer").mockResolvedValue("ada");
    vi.spyOn(Review, "isOpen").mockResolvedValue(false);
    vi.spyOn(ReviewerRun, "start").mockRejectedValue(new Error("Ran"));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(directory, { force: true, recursive: true });
});

describe("Hunk", () => {
    it("asks which reviewers to run, saying which have seen this version", async () => {
        const { hunk, open, prompts } = await command([PULL_REQUEST], [[]]);
        ReviewStore.forPullRequest(
            hunk.config.dataDir,
            { host: "github.com", name: "app", owner: "acme" },
            7
        ).updateReport("style", { headSha: "abc123", status: "done" });

        await hunk.run();

        expect(first(prompts.shown)!.options).toMatchObject([
            { hint: "Checks security", label: "security" },
            {
                hint: "Checks style; already reviewed this version",
                label: "style",
            },
        ]);
        expect(open).toHaveBeenCalledOnce();
    });

    it("doesn't ask when a flag says who to run", async () => {
        const { hunk, open, prompts } = await command([
            PULL_REQUEST,
            "--no-reviewers",
        ]);

        await hunk.run();

        expect(prompts.shown).toEqual([]);
        expect(open).toHaveBeenCalledOnce();
    });

    it("rejects a reviewer that doesn't exist before opening anything", async () => {
        const { hunk, open } = await command([PULL_REQUEST, "-r", "speed"]);

        const result = hunk.run();

        await expect(result).rejects.toThrow("speed");
        expect(open).not.toHaveBeenCalled();
    });

    it("won't open a review that's already open", async () => {
        const { hunk, open } = await command([PULL_REQUEST, "--all"]);
        vi.mocked(Review.isOpen).mockResolvedValue(true);

        const result = hunk.run();

        await expect(result).rejects.toThrow("already open");
        expect(open).not.toHaveBeenCalled();
    });
});

async function command(args: string[], answers: unknown[] = []) {
    const { prompts, terminal } = ScriptedPrompts.terminal(answers);
    const hunk = new Hunk(
        args,
        await Config.load(path.join(import.meta.dirname, "../../.."))
    );
    hunk.terminal = terminal;
    const open = vi.spyOn(Review.prototype, "open").mockResolvedValue([]);
    return { hunk, open, prompts };
}
