import { compact, first, isEmpty } from "lodash-es";
import type { FilePatch, Position } from "./patch.js";
import { Exec } from "../../shared/exec.js";

type SessionComment = {
    author: string;
    details: null | string;
    location: Position | SessionReply;
    path: string;
    summary: string;
};

type SessionReply = {
    replyTo: string;
};

type SessionNote = {
    body: string;
    filePath: string;
    noteId: string;
};

type SessionList = {
    sessions: Array<{ pid: number; sessionId: string }>;
};

type SessionReview = {
    review: { files: FilePatch[] };
};

type AppliedComments = {
    result: { applied: Array<{ commentId: string }> };
};

type SessionNotes = {
    comments: SessionNote[];
};

class HunkSession {
    readonly #id: string;

    constructor(id: string) {
        this.#id = id;
    }

    static async find(pid: number): Promise<HunkSession | null> {
        const { sessions } = JSON.parse(
            await Exec.run("hunk", ["session", "list", "--json"])
        ) as SessionList;
        const session = sessions.find((candidate) => candidate.pid === pid);
        return session == null ? null : new HunkSession(session.sessionId);
    }

    async add(comments: SessionComment[]): Promise<string[]> {
        const before = new Set(
            (await this.notes()).map(({ noteId }) => noteId)
        );
        try {
            return await this.#apply(comments);
        } catch (error) {
            const added = (await this.notes()).filter(
                ({ noteId }) => !before.has(noteId)
            );
            const ids = comments.map((comment) => {
                const index = added.findIndex(
                    ({ body, filePath }) =>
                        filePath === comment.path && body === bodyOf(comment)
                );
                return index === -1
                    ? null
                    : first(added.splice(index, 1))!.noteId;
            });
            const missing = comments.filter((_, index) => ids[index] == null);
            if (missing.length === comments.length) {
                throw error;
            }
            const retried = await this.#apply(missing);
            return ids.map((id) => id ?? retried.shift()!);
        }
    }

    async files(): Promise<FilePatch[]> {
        const { review } = JSON.parse(
            await Exec.run("hunk", [
                "session",
                "review",
                this.#id,
                "--include-patch",
                "--json",
            ])
        ) as SessionReview;
        return review.files.map(({ patch, path }) => ({ patch, path }));
    }

    async notes(): Promise<SessionNote[]> {
        const { comments } = JSON.parse(
            await Exec.run("hunk", [
                "session",
                "comment",
                "list",
                this.#id,
                "--type",
                "all",
                "--json",
            ])
        ) as SessionNotes;
        return comments;
    }

    async remove(noteId: string): Promise<void> {
        await Exec.run("hunk", ["session", "comment", "rm", this.#id, noteId]);
    }

    async #apply(comments: SessionComment[]): Promise<string[]> {
        if (isEmpty(comments)) {
            return [];
        }
        const output = await Exec.run(
            "hunk",
            ["session", "comment", "apply", this.#id, "--stdin", "--json"],
            {
                input: JSON.stringify({
                    comments: comments.map(
                        ({ author, details, location, path, summary }) => ({
                            author,
                            rationale: details ?? undefined,
                            summary,
                            ...("replyTo" in location
                                ? location
                                : {
                                      filePath: path,
                                      [location.side === "new"
                                          ? "newLine"
                                          : "oldLine"]: location.line,
                                  }),
                        })
                    ),
                }),
            }
        );
        return (JSON.parse(output) as AppliedComments).result.applied.map(
            ({ commentId }) => commentId
        );
    }
}

function bodyOf(comment: SessionComment): string {
    return compact([comment.summary, comment.details]).join("\n\n");
}

export type { SessionComment };
export { HunkSession };
