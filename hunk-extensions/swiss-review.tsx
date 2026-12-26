import type { ExtensionPaneProps, HunkExtensionAPI } from "hunkdiff/extension";
import { useEffect, useState } from "react";
import type { Note } from "../dist/topics/hunk/notes.js";
import type {
    ReviewReport,
    UnplacedComment,
} from "../dist/topics/hunk/review-store.js";
import type { ClusterControls } from "./clusters.tsx";
import { Notes } from "../dist/topics/hunk/notes.js";
import { ReviewStore } from "../dist/topics/hunk/review-store.js";
import { HunkSession } from "../dist/topics/hunk/session.js";
import { registerAskReviewers } from "./ask-reviewers.tsx";
import { registerClusters } from "./clusters.tsx";
import { registerFixNotes } from "./fix-notes.tsx";
import { registerHeldNotes } from "./held-notes.tsx";
import { registerPick } from "./pick.tsx";
import { registerResolveThread } from "./resolve-thread.tsx";
import { registerSubmitReview } from "./submit-review.tsx";
import { registerViewedFiles } from "./viewed-files.tsx";

type RowTone = "accent" | "badgeRemoved" | "muted" | "text";

type Row = {
    indent: number;
    path?: string;
    text: string;
    tone: RowTone;
};

const PANE = "swiss-review";
const POLL_MS = 1000;
const STATUS_LABELS = {
    done: "",
    failed: " (failed)",
    running: " (reviewing...)",
    stopped: " (stopped before it finished)",
};

export default function swissReview(hunk: HunkExtensionAPI) {
    const directory = process.env[ReviewStore.ENVIRONMENT_VARIABLE];
    if (directory == null || directory === "") {
        return;
    }
    const store = new ReviewStore(directory);
    const typedPaths = new Map<string, string>();
    const pathsByFileKey = new Map<string, string>();
    let isLocating = false;

    async function locateNotes() {
        if (isLocating) {
            return;
        }
        isLocating = true;
        try {
            const session = await HunkSession.find(process.pid);
            while (session != null && store.notes().some(isUnlocated)) {
                const sessionNotes = await session.notes();
                const unlocated = store.notes().filter(isUnlocated);
                const found = sessionNotes.filter(({ noteId }) =>
                    unlocated.some((note) => note.sessionNoteId === noteId)
                );
                if (found.length === 0) {
                    return;
                }
                store.updateNotes((notes) =>
                    found.reduce(
                        (located, { filePath, noteId }) =>
                            Notes.locate(located, noteId, filePath),
                        notes
                    )
                );
            }
        } finally {
            isLocating = false;
        }
    }

    hunk.configureSession({ viewPreferences: "transient" });
    store.savePid(process.pid);
    const files = registerViewedFiles(hunk, store);
    const clusters =
        files == null ? null : registerClusters(hunk, store, files);
    registerHeldNotes(hunk, store);
    const pick = registerPick(hunk);
    registerAskReviewers(hunk, store, pick, PANE);
    registerSubmitReview(hunk, store, pick);
    registerFixNotes(hunk, store, pick);
    registerResolveThread(hunk, store);

    hunk.on("note_created", ({ note }) => {
        typedPaths.set(note.id, note.filePath);
    });

    hunk.on("note_changed", async ({ kind, note }) => {
        const path =
            typedPaths.get(note.id) ?? pathsByFileKey.get(note.fileKey) ?? null;
        if (path != null) {
            pathsByFileKey.set(note.fileKey, path);
        }
        const notes = store.updateNotes((saved) =>
            Notes.apply(saved, { kind, note, path })
        );
        if (notes.some(isUnlocated)) {
            await locateNotes();
        }
    });

    hunk.registerPane({
        component: (props) => (
            <ReviewPane {...props} clusters={clusters} store={store} />
        ),
        defaultOpen: store.reports().length > 0 || store.notes().length > 0,
        id: PANE,
        placement: "left",
        title: "Review",
        width: { max: 80, min: 24, preferred: 40 },
    });

    hunk.registerCommand(
        { id: "toggle-review", key: "alt+j", title: "Toggle review summary" },
        (context) => context.panes.toggle(PANE)
    );

    hunk.registerCommand(
        { id: "clear-lost-notes", title: "Clear notes whose code is gone" },
        (context) => {
            const lost = lostNotes(store.notes());
            store.updateNotes((notes) =>
                notes.filter(
                    (note) => !lost.some(({ key }) => key === note.key)
                )
            );
            context.notify(
                lost.length === 0
                    ? "No notes to clear"
                    : `Cleared ${lost.length} ${lost.length === 1 ? "note" : "notes"}`
            );
        }
    );
}

function ReviewPane({
    actions,
    clusters,
    files,
    selectedFileId,
    store,
    theme,
}: ExtensionPaneProps & {
    clusters: ClusterControls | null;
    store: ReviewStore;
}) {
    useVersion(store);
    const rows = rowsOf(store.reports(), store.notes());

    return (
        <scrollbox scrollY={true} width="100%" height="100%">
            {rows.map((row, index) => {
                const file = files.find(({ path }) => path === row.path);
                const isSelected = file != null && file.id === selectedFileId;
                return (
                    <box key={index} paddingLeft={row.indent} width="100%">
                        <text
                            content={row.text}
                            onMouseDown={
                                row.path == null
                                    ? undefined
                                    : () => {
                                          if (file == null) {
                                              clusters?.open(
                                                  row.path!,
                                                  actions.notify
                                              );
                                          } else {
                                              actions.selectFile(file.id);
                                          }
                                      }
                            }
                            style={{
                                fg: theme[isSelected ? "accent" : row.tone],
                                wrapMode: "word",
                            }}
                        />
                    </box>
                );
            })}
        </scrollbox>
    );
}

function useVersion(store: ReviewStore) {
    const [version, setVersion] = useState(() => store.version());
    useEffect(() => {
        const timer = setInterval(() => setVersion(store.version()), POLL_MS);
        return () => clearInterval(timer);
    }, [store]);
    return version;
}

function rowsOf(reports: ReviewReport[], notes: Note[]): Row[] {
    const lost = lostNotes(notes);
    const resolved = notes.filter((note) => note.resolved != null);
    if (reports.length === 0 && lost.length === 0 && resolved.length === 0) {
        return [
            {
                indent: 1,
                text: "No reviewers have run. Press A to ask some.",
                tone: "muted",
            },
        ];
    }
    return [
        ...(lost.length === 0
            ? []
            : [
                  heading("Your notes on code that's gone"),
                  ...lost.flatMap(lostRows),
                  blank(),
              ]),
        ...reports.flatMap(reportRows),
        ...(resolved.length === 0
            ? []
            : [
                  heading(`Resolved (${resolved.length})`),
                  ...resolved.flatMap((note) => resolvedRows(note, notes)),
              ]),
    ];
}

function reportRows(report: ReviewReport): Row[] {
    const { error, fileClusters, reviewer, status, summary, unplaced } = report;
    return [
        heading(`${reviewer}${STATUS_LABELS[status]}`),
        ...(error == null
            ? []
            : [{ indent: 2, text: error, tone: "badgeRemoved" as const }]),
        ...(summary == null
            ? []
            : [{ indent: 2, text: summary, tone: "text" as const }]),
        ...(fileClusters.length === 0
            ? []
            : [
                  blank(),
                  {
                      indent: 2,
                      text: "Press o to read these one at a time",
                      tone: "muted" as const,
                  },
              ]),
        ...fileClusters.flatMap(({ files, label, reason }) => [
            blank(),
            { indent: 2, text: label, tone: "accent" as const },
            { indent: 2, text: reason, tone: "muted" as const },
            ...files.map((path) => fileRow(path, path)),
        ]),
        ...(unplaced.length === 0
            ? []
            : [
                  blank(),
                  {
                      indent: 2,
                      text: "Not on the diff",
                      tone: "accent" as const,
                  },
                  ...unplaced.flatMap(unplacedRows),
              ]),
        blank(),
    ];
}

function resolvedRows(note: Note, notes: Note[]): Row[] {
    const { key, line, path, resolved } = note;
    return [
        fileRow(
            `✓ ${Notes.OUTCOMES[resolved!.outcome]} · ${path ?? "?"}:${line}`,
            path ?? undefined
        ),
        ...Notes.thread(notes, key).flatMap(
            ({ author, details, source, summary }) =>
                textRows(
                    `${source === "user" ? "you" : author}: ${summary}`,
                    details
                )
        ),
        blank(),
    ];
}

function lostRows({ details, line, path, summary }: Note): Row[] {
    return [
        fileRow(`${path ?? "?"}:${line}`, path ?? undefined),
        ...textRows(summary, details),
    ];
}

function unplacedRows({ details, path, summary }: UnplacedComment): Row[] {
    return [fileRow(path, path), ...textRows(summary, details)];
}

function textRows(summary: string, details: null | string): Row[] {
    return [
        { indent: 4, text: summary, tone: "text" },
        ...(details == null
            ? []
            : [{ indent: 4, text: details, tone: "muted" as const }]),
    ];
}

function fileRow(text: string, path: string | undefined): Row {
    return { indent: 3, path, text, tone: "muted" };
}

function heading(text: string): Row {
    return { indent: 1, text, tone: "accent" };
}

function blank(): Row {
    return { indent: 0, text: " ", tone: "text" };
}

// A resolved thread whose code is gone is listed with the resolved ones instead.
function lostNotes(notes: Note[]): Note[] {
    return Notes.open(notes).filter(({ status }) => status === "lost");
}

function isUnlocated({ path, sessionNoteId }: Note): boolean {
    return path == null && sessionNoteId != null;
}
