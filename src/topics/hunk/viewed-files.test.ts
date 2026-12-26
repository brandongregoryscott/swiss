import { first } from "lodash-es";
import { describe, expect, it } from "vitest";
import type { FileViewedState } from "../../shared/git/github.js";
import type { ViewedState } from "./review-store.js";
import type { DiffFile } from "./viewed-files.js";
import { ViewedFiles } from "./viewed-files.js";

const EMPTY: ViewedState = { headSha: null, marks: {}, pending: {} };
const ONE = "@@ -1,2 +1,2 @@\n context\n-old\n+new\n";
const TWO = "@@ -20 +20 @@\n-before\n+after\n";

describe("ViewedFiles", () => {
    it("keeps a mark when a rebase only moves the change", () => {
        const state = viewedState(file("a.ts", `index 1..2\n${ONE}`));

        const viewed = open(
            [
                file(
                    "a.ts",
                    `index 3..4\n${ONE.replace("-1,2 +1,2", "-9,2 +9,2")}`
                ),
            ],
            state
        );

        expect(viewed.get("a.ts")).toMatchObject({
            isChanged: false,
            isViewed: true,
        });
    });

    it("says a file changed since you viewed it, keeping the hunks that didn't", () => {
        const state = viewedState(file("a.ts", ONE + TWO));

        const viewed = open(
            [file("a.ts", ONE + TWO.replace("after", "later"))],
            state
        );

        expect(viewed.get("a.ts")).toMatchObject({
            checked: [true, false],
            isChanged: true,
            isViewed: false,
        });
        expect(first(viewed.sections())!.files).toHaveLength(1);
    });

    it("asks for another look when a hunk you viewed was removed", () => {
        const state = viewedState(file("a.ts", ONE + TWO));

        const viewed = open([file("a.ts", ONE)], state);

        expect(viewed.get("a.ts")).toMatchObject({
            checked: [false],
            isChanged: true,
        });
    });

    it("tells apart hunks that read the same", () => {
        const viewed = open([file("a.ts", TWO + TWO)]);

        viewed.toggle("a.ts", 1);

        expect(viewed.get("a.ts")!.checked).toEqual([false, true]);
    });

    it("lists and moves through only a cluster's files, in its order", () => {
        const viewed = open([
            file("a.ts", ONE),
            file("b/c.ts", ONE),
            file("d.ts", ONE),
        ]);
        const visible = new Set(["a.ts", "b/c.ts", "d.ts"]);

        viewed.focus(["d.ts", "a.ts"]);

        expect(viewed.ordered.map(({ file: { path } }) => path)).toEqual([
            "d.ts",
            "a.ts",
        ]);
        expect(viewed.next("d.ts", visible)!.file.path).toBe("a.ts");
        expect(viewed.next("a.ts", visible)!.file.path).toBe("d.ts");
        expect(viewed.count).toBe(3);

        viewed.focus(null);

        expect(viewed.ordered).toHaveLength(3);
    });

    it("marks the file once every hunk is marked", () => {
        const viewed = open([file("a.ts", ONE + TWO)]);

        viewed.toggle("a.ts", 0);
        const isPartlyViewed = viewed.get("a.ts")!.isViewed;
        viewed.toggle("a.ts", 1);

        expect(isPartlyViewed).toBe(false);
        expect(viewed.get("a.ts")!.isViewed).toBe(true);
        expect(viewed.state().pending).toEqual({ "a.ts": true });
    });

    it("treats a file Hunk can't show as changed after new commits", () => {
        const binary = file("logo.png", "Binary file skipped: logo.png");
        const state = viewedState(binary);

        const same = open([binary], state);
        const later = open([binary], state, "def");

        expect(same.get("logo.png")!.isViewed).toBe(true);
        expect(later.get("logo.png")).toMatchObject({
            isChanged: true,
            isViewed: false,
        });
    });

    it("undoes marks, putting back that a file had changed", () => {
        const state = viewedState(file("a.ts", ONE));
        const viewed = open([file("a.ts", TWO)], state);

        viewed.toggle("a.ts");
        viewed.undo();

        expect(viewed.get("a.ts")).toMatchObject({
            isChanged: true,
            isViewed: false,
        });
        expect(viewed.canUndo).toBe(false);
    });

    it("moves through files left to view in the order they're listed", () => {
        const viewed = open([
            file("src/b.ts", ONE),
            { ...file("new.ts", ONE), changeType: "new" },
            file("docs/a.md", ONE),
            file("src/c.ts", ONE),
        ]);
        const ids = new Set(["docs/a.md", "new.ts", "src/b.ts", "src/c.ts"]);
        viewed.toggle("src/c.ts");

        expect(viewed.ordered.map(({ file: { path } }) => path)).toEqual([
            "src/b.ts",
            "src/c.ts",
            "docs/a.md",
            "new.ts",
        ]);
        expect(viewed.next("src/b.ts", ids)!.file.path).toBe("docs/a.md");
        expect(viewed.next("new.ts", ids)!.file.path).toBe("src/b.ts");
        expect(viewed.next("src/b.ts", ids, "backward")!.file.path).toBe(
            "new.ts"
        );
    });

    it("dims the lines of hunks you've viewed", () => {
        const viewed = open([file("a.ts", ONE + TWO)]);

        viewed.toggle("a.ts", 1);

        expect(viewed.dimmedLines("a.ts")).toEqual([
            { line: 20, range: [0, 6], side: "old", tone: "dim" },
            { line: 20, range: [0, 5], side: "new", tone: "dim" },
        ]);
    });
});

describe("ViewedFiles.reconcile", () => {
    const MARKED = viewedState(file("a.ts", ONE));
    const CHANGED = viewedState(file("a.ts", TWO));
    const testCases: Array<{
        expected: { isChanged?: boolean; isViewed: boolean };
        github: FileViewedState;
        name: string;
        pushes?: boolean[];
        state: ViewedState;
    }> = [
        {
            expected: { isViewed: true },
            github: "VIEWED",
            name: "viewed on GitHub only",
            state: EMPTY,
        },
        {
            expected: { isViewed: false },
            github: "UNVIEWED",
            name: "unticked on GitHub",
            state: MARKED,
        },
        {
            expected: { isChanged: true, isViewed: false },
            github: "DISMISSED",
            name: "viewed on GitHub, then changed",
            state: EMPTY,
        },
        {
            expected: { isViewed: true },
            github: "DISMISSED",
            name: "rebased without its diff changing",
            pushes: [true],
            state: MARKED,
        },
        {
            expected: { isChanged: false, isViewed: true },
            github: "VIEWED",
            name: "changed, then viewed on GitHub",
            state: CHANGED,
        },
        {
            expected: { isChanged: true, isViewed: false },
            github: "UNVIEWED",
            name: "changed, and not viewed on GitHub",
            state: CHANGED,
        },
        {
            expected: { isViewed: true },
            github: "UNVIEWED",
            name: "marked here but never sent",
            pushes: [true],
            state: { ...MARKED, pending: { "a.ts": true } },
        },
        {
            expected: { isViewed: false },
            github: "VIEWED",
            name: "unmarked here but never sent",
            pushes: [false],
            state: { ...EMPTY, pending: { "a.ts": false } },
        },
        {
            expected: { isChanged: true, isViewed: false },
            github: "UNVIEWED",
            name: "marked here but never sent, then changed",
            state: { ...CHANGED, pending: { "a.ts": true } },
        },
    ];

    it.each(testCases)("handles a file $name", (testCase) => {
        const { expected, github, pushes = [], state } = testCase;
        const viewed = open([file("a.ts", ONE)], state);

        const result = viewed.reconcile(new Map([["a.ts", github]]));

        expect(viewed.get("a.ts")).toMatchObject(expected);
        expect(result.map(({ isViewed }) => isViewed)).toEqual(pushes);
    });

    it("doesn't send a file with only some hunks viewed", () => {
        const viewed = open([file("a.ts", ONE + TWO)]);
        viewed.toggle("a.ts", 0);

        const pushes = viewed.reconcile(new Map([["a.ts", "UNVIEWED"]]));

        expect(pushes).toEqual([]);
        expect(viewed.get("a.ts")!.checked).toEqual([true, false]);
    });

    it("unmarks a file on GitHub when one of its hunks is unmarked here", () => {
        const viewed = open([file("a.ts", ONE + TWO)]);
        viewed.reconcile(new Map([["a.ts", "VIEWED"]]));

        viewed.toggle("a.ts", 0);

        expect(viewed.reconcile(new Map([["a.ts", "VIEWED"]]))).toEqual([
            { isViewed: false, path: "a.ts" },
        ]);
    });

    it("skips files GitHub doesn't list", () => {
        const viewed = open([file("a.ts", ONE)]);
        viewed.toggle("a.ts");

        expect(viewed.reconcile(new Map())).toEqual([]);
        expect(viewed.state().pending).toEqual({});
        expect(viewed.get("a.ts")!.isViewed).toBe(true);
    });

    it("keeps a change made while the last one was being sent", () => {
        const viewed = open([file("a.ts", ONE)]);
        viewed.toggle("a.ts");
        const pushes = viewed.reconcile(new Map([["a.ts", "UNVIEWED"]]));

        viewed.toggle("a.ts");
        viewed.confirm(pushes);

        expect(viewed.state().pending).toEqual({ "a.ts": false });
    });
});

function file(path: string, patch: string): DiffFile {
    return {
        changeType: "change",
        hunks: [...patch.matchAll(/^@@/gm)].map((_, index) => ({ index })),
        id: path,
        patch,
        path,
        stats: { additions: 1, deletions: 1 },
    };
}

function open(
    files: DiffFile[],
    state: ViewedState = EMPTY,
    headSha = "abc"
): ViewedFiles {
    return new ViewedFiles({ files, headSha, state });
}

// What's saved once GitHub has confirmed the mark.
function viewedState(viewedFile: DiffFile): ViewedState {
    const viewed = open([viewedFile]);
    viewed.toggle(viewedFile.id);
    return { ...viewed.state(), pending: {} };
}
