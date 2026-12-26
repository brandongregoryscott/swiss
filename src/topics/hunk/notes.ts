import { compact, findIndex, isEmpty, minBy } from "lodash-es";
import { randomUUID } from "node:crypto";
import type { FilePatch, PatchLine, Position } from "./patch.js";
import { Text } from "../../shared/text.js";
import { Patch } from "./patch.js";

type NoteSource = "agent" | "user";

type NoteStatus = "dismissed" | "lost" | "placed";

// How a thread was resolved.
type Outcome = "done" | "wontFix";

type Resolution = {
    at: string;
    outcome: Outcome;
};

type Note = {
    author: string;
    createdAt: string;
    details: null | string;
    // A reviewer's comment that hasn't been put in Hunk yet, since that needs its file to be showing.
    isHeld?: boolean;
    key: string;
    line: number;
    parentKey: null | string;
    path: null | string;
    // When it was posted to GitHub. Notes saved before posting existed don't have it.
    postedAt?: string;
    // On a thread's first note, once the thread is resolved. Its sessionNoteId is then the short note
    // that stands in for the thread.
    resolved?: Resolution;
    // When it was last sent to Claude Code to fix, or copied to paste into it.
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

type ShownNote = {
    author: string;
    details: null | string;
    summary: string;
};

type PlacedComment = {
    author: string;
    details: null | string;
    location: Position;
    path: string;
    summary: string;
};

type ScoredPosition = {
    distance: number;
    line: number;
    score: number;
};

const CONTEXT_LINES = 3;
const STAND_IN_WIDTH = 80;

class Notes {
    // Who replies to notes sent to be fixed.
    static readonly FIXER = "fix agent";

    static readonly OUTCOMES: Record<Outcome, string> = {
        done: "Done",
        wontFix: "Won't fix",
    };

    static apply(notes: Note[], change: NoteChange): Note[] {
        const { kind, note, path } = change;
        const known = findIndex(notes, { sessionNoteId: note.id });
        if (kind === "removed") {
            return notes.flatMap((saved, index) => {
                if (index !== known) {
                    return [saved];
                }
                // Deleting the note that stands in for a thread doesn't delete the thread.
                if (saved.resolved != null) {
                    return [{ ...saved, sessionNoteId: null }];
                }
                return saved.source === "user"
                    ? []
                    : [{ ...saved, status: "dismissed" as const }];
            });
        }
        if (known !== -1) {
            if (notes[known]!.resolved != null) {
                return notes;
            }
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
        const shown = new Set(Notes.shown(notes));
        const restored = notes.findIndex(
            (saved) =>
                shown.has(saved) &&
                saved.line === position.line &&
                saved.side === position.side &&
                (path == null || saved.path === path) &&
                isShownAs(saved, notes, note)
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
            if (Notes.isResolved(notes, note)) {
                return [{ ...note, status: "lost" as const }];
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
        // A held note goes back in with the rest.
        return notes.map(({ isHeld: _, ...note }) => ({
            ...note,
            sessionNoteId: null,
        }));
    }

    static hasReplies(notes: Note[], note: Note): boolean {
        return !isEmpty(Notes.replies(notes, note));
    }

    // The held notes that can go in Hunk now.
    static held(notes: Note[], showing: ReadonlySet<string>): Note[] {
        return Notes.shown(notes).filter(
            ({ isHeld, path }) =>
                isHeld === true && path != null && showing.has(path)
        );
    }

    // Reviewers' comments as notes, for Hunk to show once their files are.
    static hold(comments: PlacedComment[]): Note[] {
        const createdAt = new Date().toISOString();
        return comments.map(({ author, details, location, path, summary }) => ({
            author,
            createdAt,
            details,
            isHeld: true,
            key: randomUUID(),
            line: location.line,
            parentKey: null,
            path,
            sessionNoteId: null,
            side: location.side,
            source: "agent",
            status: "placed",
            summary,
        }));
    }

    static isResolved(notes: Note[], note: Note): boolean {
        return Notes.root(notes, note).resolved != null;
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

    // Notes in threads that aren't resolved.
    static open(notes: Note[]): Note[] {
        return notes.filter((note) => !Notes.isResolved(notes, note));
    }

    // Marks held notes as put in Hunk.
    static release(notes: Note[], keys: ReadonlySet<string>): Note[] {
        return notes.map((note) => {
            if (!keys.has(note.key)) {
                return note;
            }
            const { isHeld: _, ...released } = note;
            return released;
        });
    }

    static replies(notes: Note[], note: Note): Note[] {
        return notes
            .filter(
                ({ parentKey, status }) =>
                    parentKey === note.key && status === "placed"
            )
            .flatMap((reply) => [reply, ...Notes.replies(notes, reply)]);
    }

    // The first note of note's thread.
    static root(notes: Note[], note: Note): Note {
        const parent = notes.find(({ key }) => key === note.parentKey);
        return parent == null ? note : Notes.root(notes, parent);
    }

    // The notes that belong in Hunk and aren't there. A resolved thread's replies don't.
    static shown(notes: Note[]): Note[] {
        return notes.filter(
            (note) =>
                note.sessionNoteId == null &&
                note.status === "placed" &&
                (note.resolved != null || !Notes.isResolved(notes, note))
        );
    }

    // What Hunk shows for a note: itself, or the short note that stands in for a resolved thread.
    static shownAs(note: Note, notes: Note[]): ShownNote {
        const { author, details, resolved, source, summary } = note;
        if (resolved == null) {
            return {
                author: source === "user" ? "you" : author,
                details,
                summary,
            };
        }
        const replies = Notes.thread(notes, note.key).length - 1;
        return {
            author: `✓ ${Notes.OUTCOMES[resolved.outcome]}`,
            details: null,
            summary: compact([
                Text.truncate(summary.replace(/\s+/g, " "), STAND_IN_WIDTH),
                replies === 0
                    ? null
                    : `(${Text.pluralize(replies, "reply", "replies")})`,
                // Hunk's own row of keys on a note can't be added to.
                "· C to reopen",
            ]).join(" "),
        };
    }

    // A note and everything under it, with each reply after the note it answers.
    static thread(notes: Note[], key: string): Note[] {
        return [
            ...notes.filter((note) => note.key === key),
            ...notes
                .filter(({ parentKey }) => parentKey === key)
                .flatMap((reply) => Notes.thread(notes, reply.key)),
        ];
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

function isShownAs(saved: Note, notes: Note[], note: ChangedNote): boolean {
    const { details, summary } = Notes.shownAs(saved, notes);
    return sameText(summary, note.summary) && sameText(details, note.rationale);
}

function sameText(
    left: null | string | undefined,
    right: null | string | undefined
): boolean {
    return (left ?? "").trim() === (right ?? "").trim();
}

export type { ChangedNote, Note, NoteChange, Outcome, PlacedComment };
export { Notes };
