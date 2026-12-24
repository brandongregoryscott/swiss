import { compact, isEmpty, partition, sortBy, uniq } from "lodash-es";
import type { Note, Outcome } from "./notes.js";
import type { Position } from "./patch.js";
import type { ReviewStore } from "./review-store.js";
import type { HunkSession } from "./session.js";
import { Notes } from "./notes.js";
import { Patch } from "./patch.js";

type Place = {
    hunk: null | number;
    patch: string;
    path: string;
    // The line the cursor is on, when it's on one.
    position: null | Position;
};

type AddOptions = {
    // Every saved note, for what a resolved thread is made of.
    notes: Note[];
    // The notes to put in Hunk.
    shown: Note[];
};

// Notes with their replies. Hunk can't collapse a note, so a resolved thread is swapped for one
// short note, and everything it said stays in the store.
class Threads {
    // Puts notes in Hunk, with replies on the notes they answer.
    static async add(session: HunkSession, options: AddOptions): Promise<void> {
        const { notes, shown } = options;
        const ids = new Map<string, string>();
        let waiting = sortBy(shown, "createdAt");
        while (!isEmpty(waiting)) {
            const [ready, later] = partition(
                waiting,
                ({ parentKey }) => parentKey == null || ids.has(parentKey)
            );
            if (isEmpty(ready)) {
                return;
            }
            const added = await session.add(
                ready.map((note) => ({
                    ...Notes.shownAs(note, notes),
                    location:
                        note.parentKey == null
                            ? { line: note.line, side: note.side }
                            : { replyTo: ids.get(note.parentKey)! },
                    path: note.path!,
                }))
            );
            for (const [index, note] of ready.entries()) {
                ids.set(note.key, added[index]!);
            }
            waiting = later;
        }
    }

    // The first notes of the threads at place: those on the cursor's line, or else in its hunk.
    static at(notes: Note[], place: Place): Note[] {
        const { hunk, patch, path, position } = place;
        const lines = Patch.lines(patch);
        const inHunk = notes.flatMap((note) => {
            const line = lines.find(
                (candidate) => candidate[note.side] === note.line
            );
            return note.parentKey == null &&
                note.path === path &&
                note.sessionNoteId != null &&
                line?.hunk === hunk
                ? [{ line, note }]
                : [];
        });
        const onLine = inHunk.filter(
            ({ line }) =>
                position != null && line[position.side] === position.line
        );
        return (isEmpty(onLine) ? inHunk : onLine).map(({ note }) => note);
    }

    static async reopen(
        store: ReviewStore,
        session: HunkSession,
        key: string
    ): Promise<void> {
        await change(store, session, key, null);
    }

    static async resolve(
        store: ReviewStore,
        session: HunkSession,
        key: string,
        outcome: Outcome
    ): Promise<void> {
        await change(store, session, key, outcome);
    }
}

// Saves the change before touching Hunk. If Hunk then fails, the thread is still right the next
// time the review opens, and nothing it said is lost.
async function change(
    store: ReviewStore,
    session: HunkSession,
    key: string,
    outcome: null | Outcome
): Promise<void> {
    const before = Notes.thread(store.notes(), key);
    const keys = new Set(before.map((note) => note.key));
    const notes = store.updateNotes((saved) =>
        saved.map((note) => {
            if (!keys.has(note.key)) {
                return note;
            }
            const detached = { ...note, sessionNoteId: null };
            if (note.key !== key) {
                return detached;
            }
            const { resolved: _, ...open } = detached;
            return outcome == null
                ? open
                : {
                      ...open,
                      resolved: { at: new Date().toISOString(), outcome },
                  };
        })
    );
    await Threads.add(session, {
        notes,
        shown: Notes.shown(notes).filter((note) => keys.has(note.key)),
    });
    // Hunk won't remove a note that still has replies, and thread lists replies after their note.
    const ids = uniq(compact(before.map(({ sessionNoteId }) => sessionNoteId)));
    for (const id of ids.reverse()) {
        await session.remove(id);
    }
}

export type { Place };
export { Threads };
