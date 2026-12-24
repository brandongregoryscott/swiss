import { findIndex, isEmpty, minBy } from "lodash-es";
import { randomUUID } from "node:crypto";
import type { FilePatch, PatchLine, Position } from "./patch.js";
import { Patch } from "./patch.js";

type NoteSource = "agent" | "user";

type NoteStatus = "dismissed" | "lost" | "placed";

type Note = {
    author: string;
    createdAt: string;
    details: null | string;
    key: string;
    line: number;
    parentKey: null | string;
    path: null | string;
    // When it was posted to GitHub. Notes saved before posting existed don't have it.
    postedAt?: string;
    // When it was last sent to Claude Code to fix.
    sentAt?: string;
    sessionNoteId: null | string;
    side: "new" | "old";
    source: NoteSource;
    status: NoteStatus;
    summary: string;
};

type NoteChange = {
    kind: "created" | "removed" | "updated";
    note: ChangedNote;
    path: null | string;
};

type ChangedNote = {
    anchor: { preferred?: Position };
    author?: string;
    createdAt?: string;
    id: string;
    parentId?: string;
    rationale?: string;
    source: "agent" | "ai" | "user";
    summary: string;
};

type ScoredPosition = {
    distance: number;
    line: number;
    score: number;
};

const CONTEXT_LINES = 3;

class Notes {
    // Who replies to notes sent to be fixed.
    static readonly FIXER = "fix agent";

    static apply(notes: Note[], change: NoteChange): Note[] {
        const { kind, note, path } = change;
        const known = findIndex(notes, { sessionNoteId: note.id });
        if (kind === "removed") {
            return notes.flatMap((saved, index) => {
                if (index !== known) {
                    return [saved];
                }
                return saved.source === "user"
                    ? []
                    : [{ ...saved, status: "dismissed" as const }];
            });
        }
        if (known !== -1) {
            return notes.with(known, {
                ...notes[known]!,
                details: note.rationale ?? null,
                path: path ?? notes[known]!.path,
                summary: note.summary,
            });
        }
        const position = note.anchor.preferred;
        if (position == null) {
            return notes;
        }
        const restored = notes.findIndex(
            (saved) =>
                saved.sessionNoteId == null &&
                saved.status === "placed" &&
                saved.line === position.line &&
                saved.side === position.side &&
                (path == null || saved.path === path) &&
                sameText(saved.summary, note.summary) &&
                sameText(saved.details, note.rationale)
        );
        if (restored !== -1) {
            return notes.with(restored, {
                ...notes[restored]!,
                sessionNoteId: note.id,
            });
        }
        const parent = notes.find(
            ({ sessionNoteId }) =>
                sessionNoteId != null && sessionNoteId === note.parentId
        );
        return [
            ...notes,
            {
                author: note.author ?? note.source,
                createdAt: note.createdAt ?? new Date().toISOString(),
                details: note.rationale ?? null,
                key: randomUUID(),
                line: position.line,
                parentKey: parent?.key ?? null,
                path: path ?? parent?.path ?? null,
                sessionNoteId: note.id,
                side: position.side,
                source: note.source === "user" ? "user" : "agent",
                status: "placed",
                summary: note.summary,
            },
        ];
    }

    static carry(
        notes: Note[],
        before: FilePatch[],
        after: FilePatch[]
    ): Note[] {
        return notes.flatMap((note) => {
            if (note.sessionNoteId != null || note.status !== "placed") {
                return [note];
            }
            const line = newLine(note, before, after);
            if (line != null) {
                return [{ ...note, line }];
            }
            if (note.source === "agent") {
                return [];
            }
            const parent = notes.find(({ key }) => key === note.parentKey);
            return [
                {
                    ...note,
                    details:
                        parent == null
                            ? note.details
                            : `In reply to: ${parent.summary}`,
                    status: "lost" as const,
                },
            ];
        });
    }

    static detach(notes: Note[]): Note[] {
        return notes.map((note) => ({ ...note, sessionNoteId: null }));
    }

    static hasReplies(notes: Note[], note: Note): boolean {
        return !isEmpty(Notes.replies(notes, note));
    }

    // Notes picked for you when sending or posting them. A reply isn't, since it answers a reviewer
    // only you can see.
    static isYours(note: Note): boolean {
        return note.source === "user" && note.parentKey == null;
    }

    static locate(notes: Note[], sessionNoteId: string, path: string): Note[] {
        return notes.map((note) =>
            note.sessionNoteId === sessionNoteId ? { ...note, path } : note
        );
    }

    static replies(notes: Note[], note: Note): Note[] {
        return notes
            .filter(
                ({ parentKey, status }) =>
                    parentKey === note.key && status === "placed"
            )
            .flatMap((reply) => [reply, ...Notes.replies(notes, reply)]);
    }
}

function newLine(
    note: Note,
    before: FilePatch[],
    after: FilePatch[]
): null | number {
    const beforePatch = before.find(({ path }) => path === note.path)?.patch;
    const afterPatch = after.find(({ path }) => path === note.path)?.patch;
    if (afterPatch == null || beforePatch == null) {
        return null;
    }
    if (afterPatch === beforePatch) {
        return note.line;
    }
    const beforeLines = Patch.side(beforePatch, note.side);
    const afterLines = Patch.side(afterPatch, note.side);
    const index = beforeLines.findIndex(
        (line) => line[note.side] === note.line
    );
    if (index === -1) {
        return null;
    }
    const { text } = beforeLines[index]!;
    const candidates = afterLines.flatMap((line, candidate) =>
        line.text === text
            ? [
                  {
                      distance: Math.abs(line[note.side]! - note.line),
                      line: line[note.side]!,
                      score: sharedContext(
                          beforeLines,
                          index,
                          afterLines,
                          candidate
                      ),
                  },
              ]
            : []
    );
    const best = bestOf(candidates);
    if (best == null) {
        return null;
    }
    const isAmbiguous = candidates.length > 1 || !/\w{3}/.test(text);
    return isAmbiguous && best.score === 0 ? null : best.line;
}

function bestOf(candidates: ScoredPosition[]): ScoredPosition | undefined {
    if (isEmpty(candidates)) {
        return undefined;
    }
    const score = Math.max(...candidates.map((candidate) => candidate.score));
    return minBy(
        candidates.filter((candidate) => candidate.score === score),
        "distance"
    );
}

function sharedContext(
    before: PatchLine[],
    beforeIndex: number,
    after: PatchLine[],
    afterIndex: number
): number {
    let shared = 0;
    for (let offset = -CONTEXT_LINES; offset <= CONTEXT_LINES; offset++) {
        const text = before[beforeIndex + offset]?.text;
        if (
            offset !== 0 &&
            text != null &&
            !isEmpty(text.trim()) &&
            after[afterIndex + offset]?.text === text
        ) {
            shared++;
        }
    }
    return shared;
}

function sameText(
    left: null | string | undefined,
    right: null | string | undefined
): boolean {
    return (left ?? "").trim() === (right ?? "").trim();
}

export type { ChangedNote, Note, NoteChange };
export { Notes };
