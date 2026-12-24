import type { ExtensionCommandContext } from "hunkdiff/extension";
import type { Note } from "../dist/topics/hunk/notes.js";

type PickNotesOptions = {
    candidates: Note[];
    describe?: (note: Note) => string;
    picked: Note[];
    title: string;
};

// Hunk's dialogs only take one choice, so this asks again after each note is picked or dropped.
export async function pickNotes(
    context: ExtensionCommandContext,
    {
        candidates,
        describe = () => "",
        picked: initial,
        title,
    }: PickNotesOptions
): Promise<Note[] | null> {
    if (candidates.length === 0) {
        return [];
    }
    let picked = initial;
    while (true) {
        const done = `Continue with ${countNotes(picked)}`;
        const labels = candidates.map(
            (note, index) =>
                `${picked.includes(note) ? "[x]" : "[ ]"} ${index + 1}. ${describe(note)}${labelOf(note)}`
        );
        const choice = await context.dialogs.select({
            options: [done, ...labels],
            title,
        });
        if (choice == null) {
            return null;
        }
        if (choice === done) {
            return picked;
        }
        const note = candidates[labels.indexOf(choice)]!;
        picked = candidates.filter(
            (candidate) => picked.includes(candidate) !== (candidate === note)
        );
    }
}

export function countNotes(notes: Note[]): string {
    return notes.length === 0
        ? "no comments"
        : `${notes.length} ${notes.length === 1 ? "comment" : "comments"}`;
}

function labelOf({ author, line, path, source, summary }: Note): string {
    const name = path!.slice(path!.lastIndexOf("/") + 1);
    return `${source === "user" ? "you" : author} ${name}:${line} ${summary.replace(/\s+/g, " ")}`;
}
