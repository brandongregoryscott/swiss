import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileViewedState } from "../../shared/git/github.js";
import { CommandError } from "../../shared/exec.js";
import { GitHub } from "../../shared/git/github.js";
import { ReviewStore } from "./review-store.js";
import { ViewedFiles } from "./viewed-files.js";
import { ViewedSync } from "./viewed-sync.js";

const REPO = { host: "github.com", name: "app", owner: "acme" };
const PULL_REQUEST = {
    branch: "widget",
    clones: [],
    headSha: "abc",
    isFork: false,
    isYours: false,
    number: 7,
    repo: REPO,
    title: "Add widgets",
};

let dataDir: string;
let problems: string[];
let store: ReviewStore;
let sync: ViewedSync;

beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "swiss-hunk-"));
    problems = [];
    store = ReviewStore.forPullRequest(dataDir, REPO, 7);
    sync = new ViewedSync({
        onChange: () => {},
        onProblem: (problem) => problems.push(problem),
        pullRequest: PULL_REQUEST,
        store,
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dataDir, { force: true, recursive: true });
});

describe("ViewedSync.request", () => {
    it("sends a mark, then stops keeping it as unsent", async () => {
        const { setFilesViewed } = stubGitHub("UNVIEWED");
        const viewed = markedFiles();

        await sync.request(viewed);

        expect(setFilesViewed).toHaveBeenCalledWith(REPO, "PR_1", [
            { isViewed: true, path: "a.ts" },
        ]);
        expect(store.viewed().pending).toEqual({});
        expect(store.viewed().marks).toHaveProperty(["a.ts"]);
    });

    it("keeps a mark to send later when GitHub can't be reached", async () => {
        const { setFilesViewed } = stubGitHub("UNVIEWED");
        setFilesViewed.mockRejectedValue(new CommandError("offline"));

        await sync.request(markedFiles());
        await sync.request(markedFiles());

        expect(store.viewed().pending).toEqual({ "a.ts": true });
        expect(problems).toEqual([expect.stringContaining("offline")]);
    });

    it("neither sends nor takes marks once new commits are pushed", async () => {
        const { setFilesViewed } = stubGitHub("UNVIEWED", "def");
        const viewed = markedFiles();

        await sync.request(viewed);

        expect(setFilesViewed).not.toHaveBeenCalled();
        expect(viewed.get("a.ts")!.isViewed).toBe(true);
        expect(problems).toEqual([expect.stringContaining("New commits")]);
    });

    it("sends a change made during a request afterwards", async () => {
        const { setFilesViewed, viewedFiles } = stubGitHub("UNVIEWED");
        const viewed = markedFiles();
        setFilesViewed.mockImplementationOnce(() => {
            viewedFiles.mockResolvedValue(remote("VIEWED"));
            viewed.toggle("a.ts");
            void sync.request(viewed);
            return Promise.resolve();
        });

        await sync.request(viewed);

        expect(
            setFilesViewed.mock.calls.map(([, , changes]) => changes)
        ).toEqual([
            [{ isViewed: true, path: "a.ts" }],
            [{ isViewed: false, path: "a.ts" }],
        ]);
    });
});

describe("ViewedSync.flush", () => {
    it("sends what hadn't been sent when Hunk closed", async () => {
        const { setFilesViewed } = stubGitHub("UNVIEWED");
        store.saveViewed(markedFiles().state());

        await ViewedSync.flush(store, PULL_REQUEST);

        expect(setFilesViewed).toHaveBeenCalledWith(REPO, "PR_1", [
            { isViewed: true, path: "a.ts" },
        ]);
        expect(store.viewed().pending).toEqual({});
    });

    it("doesn't call GitHub when everything was sent", async () => {
        const { viewedFiles } = stubGitHub("VIEWED");

        await ViewedSync.flush(store, PULL_REQUEST);

        expect(viewedFiles).not.toHaveBeenCalled();
    });

    it("doesn't send marks made on older commits", async () => {
        const { setFilesViewed } = stubGitHub("UNVIEWED", "def");
        store.saveViewed(markedFiles().state());

        await ViewedSync.flush(store, { ...PULL_REQUEST, headSha: "def" });
        await ViewedSync.flush(store, PULL_REQUEST);

        expect(setFilesViewed).not.toHaveBeenCalled();
        expect(store.viewed().pending).toEqual({ "a.ts": true });
    });
});

function markedFiles(): ViewedFiles {
    const viewed = new ViewedFiles({
        files: [
            {
                hunks: [{ index: 0 }],
                id: "a.ts",
                patch: "@@ -1 +1 @@\n-old\n+new\n",
                path: "a.ts",
                stats: { additions: 1, deletions: 1 },
            },
        ],
        headSha: "abc",
        state: { headSha: null, marks: {}, pending: {} },
    });
    viewed.toggle("a.ts");
    return viewed;
}

function remote(state: FileViewedState, headSha = "abc") {
    return { headSha, id: "PR_1", states: new Map([["a.ts", state]]) };
}

function stubGitHub(state: FileViewedState, headSha?: string) {
    return {
        setFilesViewed: vi.spyOn(GitHub, "setFilesViewed").mockResolvedValue(),
        viewedFiles: vi
            .spyOn(GitHub, "viewedFiles")
            .mockResolvedValue(remote(state, headSha)),
    };
}
