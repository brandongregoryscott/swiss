import type {
    ExtensionCommandContext,
    ExtensionKeyEvent,
    ExtensionPaneProps,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import { useSyncExternalStore } from "react";
import type { Note } from "../dist/topics/hunk/notes.js";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import { Checklist } from "../dist/topics/hunk/checklist.js";
import { Selection } from "../dist/topics/hunk/selection.js";

type PickOptions<T> = {
    candidates: T[];
    // What enter does.
    confirm: string;
    label: (item: T) => string;
    onClose?: (ticked: T[]) => void;
    subtitle?: string;
    ticked: T[];
    title: string;
};

type NotePickOptions = Omit<PickOptions<Note>, "onClose" | "ticked"> & {
    isTickedByDefault: (note: Note) => boolean;
};

export type Pick = <T>(
    context: ExtensionCommandContext,
    options: PickOptions<T>
) => Promise<T[] | null>;

type Picker<T> = PickOptions<T> & { list: Checklist<T> };

const ID = "pick";
const MAX_HEIGHT = 18;
const MIN_HEIGHT = 5;

// Hunk's own dialogs only take one choice, so this is a pane that has the keyboard while it's open.
export function registerPick(hunk: HunkExtensionAPI): Pick {
    const listeners = new Set<() => void>();
    let picker: null | Picker<unknown> = null;
    let picked: null | unknown[] = null;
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
                <PickPane
                    {...props}
                    onPick={(item) => {
                        picker?.list.pick(item);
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
        title: "Pick",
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
        title: "Pick",
    });

    return async <T,>(
        context: ExtensionCommandContext,
        options: PickOptions<T>
    ) => {
        const { candidates, ticked } = options;
        if (candidates.length === 0) {
            return [];
        }
        const list = new Checklist(candidates, ticked);
        picker = {
            ...options,
            list,
        } as unknown as Picker<unknown>;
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
        options.onClose?.(list.ticked);
        return picked as null | T[];
    };
}

export function pickNotes(
    context: ExtensionCommandContext,
    store: ReviewStore,
    pick: Pick,
    { isTickedByDefault, ...options }: NotePickOptions
): Promise<Note[] | null> {
    const { candidates } = options;
    const ticked = Selection.ticked(
        store.selection(),
        candidates,
        isTickedByDefault
    );
    return pick(context, {
        ...options,
        onClose: (after) =>
            store.saveSelection(
                Selection.save(store.selection(), {
                    after,
                    before: ticked,
                    candidates,
                })
            ),
        ticked,
    });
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

function PickPane({
    height,
    onPick,
    picker,
    theme,
    width,
}: ExtensionPaneProps & {
    onPick: (item: unknown) => void;
    picker: Picker<unknown>;
}) {
    const { confirm, label, list, subtitle, title } = picker;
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
            {rows.map(({ isCurrent, isTicked, item }, index) => (
                <text
                    content={fit(
                        `${isCurrent ? " › " : "   "}${isTicked ? "[x]" : "[ ]"} ${label(item)}`,
                        width
                    )}
                    key={index}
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

function handleKey(list: Checklist<unknown>, key: ExtensionKeyEvent) {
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
function headingRows({ subtitle }: { subtitle?: string }): number {
    return subtitle == null ? 2 : 3;
}

function fit(text: string, width: number): string {
    return text.length > width
        ? `${text.slice(0, Math.max(0, width - 1))}…`
        : text;
}
