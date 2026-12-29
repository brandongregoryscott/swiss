import { isEqual } from "lodash-es";
import type { Note } from "./notes.js";

type SavedSelection = Record<string, boolean>;

type SelectionChange = {
    after: Note[];
    before: Note[];
    candidates: Note[];
};

class Selection {
    static save(
        saved: SavedSelection,
        parameter: SelectionChange
    ): SavedSelection {
        const { after, before, candidates } = parameter;

        const ticked = new Set(after.map(({ key }) => key));
        if (isEqual(ticked, new Set(before.map(({ key }) => key)))) {
            return saved;
        }
        return {
            ...saved,
            ...Object.fromEntries(
                candidates.map(({ key }) => [key, ticked.has(key)])
            ),
        };
    }

    static ticked(
        saved: SavedSelection,
        candidates: Note[],
        isTickedByDefault: (note: Note) => boolean
    ): Note[] {
        return candidates.filter(
            (note) => saved[note.key] ?? isTickedByDefault(note)
        );
    }
}

export type { SavedSelection };
export { Selection };
