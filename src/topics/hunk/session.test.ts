import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionComment } from "./session.js";
import { Exec } from "../../shared/exec.js";
import { HunkSession } from "./session.js";

const FIRST = comment("First", { line: 3, side: "new" });
const SECOND = comment("Second", { line: 4, side: "old" });

afterEach(() => {
    vi.restoreAllMocks();
});

describe("HunkSession.find", () => {
    it("finds the session of a process", async () => {
        const run = stubRun({
            sessions: [
                { pid: 1, sessionId: "one" },
                { pid: 2, sessionId: "two" },
            ],
        });
        const session = await HunkSession.find(2);

        await session?.remove("note");

        expect(run).toHaveBeenLastCalledWith("hunk", [
            "session",
            "comment",
            "rm",
            "two",
            "note",
        ]);
    });

    it("returns null when the process has none", async () => {
        stubRun({ sessions: [] });

        const result = await HunkSession.find(2);

        expect(result).toBeNull();
    });
});

describe("HunkSession.add", () => {
    it("sends comments and replies, and returns their IDs in order", async () => {
        const run = stubRun({ comments: [] }, applied("a", "b", "c"));
        const reply = comment("Reply", { replyTo: "mcp:1" });

        const result = await new HunkSession("one").add([FIRST, SECOND, reply]);

        expect(result).toEqual(["a", "b", "c"]);
        const input = run.mock.calls[1]![2]!.input!;
        expect(JSON.parse(input)).toEqual({
            comments: [
                {
                    author: "style",
                    filePath: "app.ts",
                    newLine: 3,
                    summary: "First",
                },
                {
                    author: "style",
                    filePath: "app.ts",
                    oldLine: 4,
                    summary: "Second",
                },
                { author: "style", replyTo: "mcp:1", summary: "Reply" },
            ],
        });
    });

    it("retries only the comments that weren't added before a failure", async () => {
        const run = stubRun(
            { comments: [] },
            new Error("timed out"),
            {
                comments: [{ body: "First", filePath: "app.ts", noteId: "a" }],
            },
            applied("b")
        );

        const result = await new HunkSession("one").add([FIRST, SECOND]);

        expect(result).toEqual(["a", "b"]);
        const retried = run.mock.calls[3]![2]!.input!;
        expect(JSON.parse(retried)).toMatchObject({
            comments: [{ summary: "Second" }],
        });
    });

    it("throws when nothing was added", async () => {
        stubRun({ comments: [] }, new Error("bad line"), { comments: [] });

        const result = new HunkSession("one").add([FIRST]);

        await expect(result).rejects.toThrow("bad line");
    });
});

function stubRun(...outputs: unknown[]) {
    const run = vi.spyOn(Exec, "run").mockResolvedValue("");
    for (const output of outputs) {
        if (output instanceof Error) {
            run.mockRejectedValueOnce(output);
        } else {
            run.mockResolvedValueOnce(JSON.stringify(output));
        }
    }
    return run;
}

function applied(...ids: string[]) {
    return { result: { applied: ids.map((commentId) => ({ commentId })) } };
}

function comment(
    summary: string,
    location: SessionComment["location"]
): SessionComment {
    return {
        author: "style",
        details: null,
        location,
        path: "app.ts",
        summary,
    };
}
