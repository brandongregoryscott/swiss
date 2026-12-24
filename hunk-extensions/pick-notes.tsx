import type {
    ExtensionCommandContext,
    ExtensionKeyEvent,
    ExtensionPaneProps,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import { useSyncExternalStore } from "react";
import type { Note } from "../dist/topics/hunk/notes.js";
import { Checklist } from "../dist/topics/hunk/checklist.js";

type PickNotesOptions = {
    candidates: Note[];
    // What enter does.
    confirm: string;
    describe?: (note: Note) => string;
    subtitle?: string;
    ticked: Note[];
    title: string;
};

export type PickNotes = (
    context: ExtensionCommandContext,
    options: PickNotesOptions
) => Promise<Note[] | null>;

type Picker = PickNotesOptions & { list: Checklist<Note> };

const ID = "pick-notes";
const MAX_HEIGHT = 18;
const MIN_HEIGHT = 5;

// Hunk's own dialogs only take one choice, so this is a pane that has the keyboard while it's open.
export function registerPickNotes(hunk: HunkExtensionAPI): PickNotes {
    const listeners = new Set<() => void>();
    let picker: null | Picker = null;
    let picked: Note[] | null = null;
    let onClosed = () => {};
    let version = 0;

    function publish() {
        version += 1;
        for (const listener of listeners) {
            listener();
        }
    }

    function subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }

    hunk.registerPane({
        available: () => picker != null,
        component: (props) => {
            useSyncExternalStore(subscribe, () => version);
            return picker == null ? null : (
                <PickNotesPane
                    {...props}
                    onPick={(note) => {
                        picker?.list.pick(note);
                        publish();
                    }}
                    picker={picker}
                />
            );
        },
        defaultOpen: false,
        height: { max: MAX_HEIGHT, min: MIN_HEIGHT, preferred: MAX_HEIGHT },
        id: ID,
        placement: "bottom",
        preferredSize: () =>
            picker == null
                ? MIN_HEIGHT
                : Math.max(
                      MIN_HEIGHT,
                      Math.min(
                          MAX_HEIGHT,
                          picker.candidates.length + headingRows(picker)
                      )
                  ),
        resizable: false,
        title: "Pick notes",
    });

    hunk.registerKeyboardMode({
        id: ID,
        // Escape is Hunk's, and also ends up here.
        onExit: () => onClosed(),
        onKey: (key) => {
            if (picker == null) {
                return "exit";
            }
            if (isKey(key, "return", "enter")) {
                picked = picker.list.ticked;
                return "exit";
            }
            handleKey(picker.list, key);
            publish();
            return "handled";
        },
        title: "Pick notes",
    });

    return async (context, options) => {
        const { candidates, ticked } = options;
        if (candidates.length === 0) {
            return [];
        }
        picker = { ...options, list: new Checklist(candidates, ticked) };
        picked = null;
        publish();
        context.panes.open(ID);
        await new Promise<void>((resolve) => {
            onClosed = resolve;
            if (!context.keyboardModes.enterMode(ID)) {
                resolve();
            }
        });
        context.panes.close(ID);
        picker = null;
        publish();
        return picked;
    };
}

export function countNotes(notes: Note[]): string {
    return notes.length === 0
        ? "no comments"
        : `${notes.length} ${notes.length === 1 ? "comment" : "comments"}`;
}

export function labelOf({ author, line, path, source, summary }: Note): string {
    const name = path!.slice(path!.lastIndexOf("/") + 1);
    return `${source === "user" ? "you" : author} ${name}:${line} ${summary.replace(/\s+/g, " ")}`;
}

function PickNotesPane({
    height,
    onPick,
    picker,
    theme,
    width,
}: ExtensionPaneProps & { onPick: (note: Note) => void; picker: Picker }) {
    const { confirm, describe = () => "", list, subtitle, title } = picker;
    const rows = list.visible(Math.max(1, height - headingRows(picker)));
    const count = `${list.ticked.length} of ${list.items.length} ticked`;

    return (
        <box flexDirection="column" height="100%" width="100%">
            <text
                content={fit(` ${title}  ${count}`, width)}
                style={{ fg: theme.accent }}
            />
            {subtitle == null ? null : (
                <text
                    content={fit(` ${subtitle}`, width)}
                    style={{ fg: theme.muted }}
                />
            )}
            {rows.map(({ isCurrent, isTicked, item }) => (
                <text
                    content={fit(
                        `${isCurrent ? " › " : "   "}${isTicked ? "[x]" : "[ ]"} ${describe(item)}${labelOf(item)}`,
                        width
                    )}
                    key={item.key}
                    onMouseDown={() => onPick(item)}
                    style={{ fg: isCurrent ? theme.accent : theme.text }}
                />
            ))}
            <text
                content={fit(
                    ` space tick · a all or none · enter ${confirm} · esc cancel`,
                    width
                )}
                style={{ fg: theme.muted }}
            />
        </box>
    );
}

function handleKey(list: Checklist<Note>, key: ExtensionKeyEvent) {
    if (isKey(key, "down", "j")) {
        list.move(1);
    } else if (isKey(key, "up", "k")) {
        list.move(-1);
    } else if (isKey(key, "space", " ")) {
        list.toggle();
    } else if (isKey(key, "a")) {
        list.toggleAll();
    }
}

function isKey(
    { ctrl, meta, name, option }: ExtensionKeyEvent,
    ...names: string[]
): boolean {
    return !ctrl && !meta && !option && name != null && names.includes(name);
}

// The title, the keys and the subtitle.
function headingRows({ subtitle }: PickNotesOptions): number {
    return subtitle == null ? 2 : 3;
}

function fit(text: string, width: number): string {
    return text.length > width
        ? `${text.slice(0, Math.max(0, width - 1))}…`
        : text;
}
