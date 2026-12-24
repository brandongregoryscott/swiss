import type {
    ExtensionCommandContext,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import type { Note, Outcome } from "../dist/topics/hunk/notes.js";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import { isExternalFailure } from "../dist/shared/errors.js";
import { Notes } from "../dist/topics/hunk/notes.js";
import { HunkSession } from "../dist/topics/hunk/session.js";
import { Threads } from "../dist/topics/hunk/threads.js";
import { labelOf } from "./pick-notes.tsx";

const FRAME_MS = 20;
const STEP_LIMIT = 50;

export function registerResolveThread(
    hunk: HunkExtensionAPI,
    store: ReviewStore
) {
    let isChanging = false;

    const register = (
        id: string,
        key: string,
        title: string,
        outcome: Outcome
    ) =>
        hunk.registerCommand({ id, key, title }, async (context) => {
            if (isChanging) {
                return;
            }
            isChanging = true;
            try {
                await toggle(context, store, outcome);
            } catch (error) {
                if (!isExternalFailure(error)) {
                    throw error;
                }
                context.notify(
                    `Hunk couldn't show the change, but it's saved for next time: ${error.message}`,
                    "warning"
                );
            } finally {
                isChanging = false;
            }
        });

    register("resolve-thread", "C", "Resolve or reopen thread", "done");
    register(
        "wont-fix-thread",
        "W",
        "Resolve thread as won't fix, or reopen it",
        "wontFix"
    );
}

async function toggle(
    context: ExtensionCommandContext,
    store: ReviewStore,
    outcome: Outcome
) {
    const thread = await findThread(context, store);
    if (thread == null) {
        return;
    }
    const session = await HunkSession.find(process.pid);
    if (session == null) {
        context.notify("Hunk isn't ready yet. Try again", "warning");
        return;
    }
    if (thread.resolved == null) {
        await Threads.resolve(store, session, thread.key, outcome);
        context.notify(`Resolved thread: ${Notes.OUTCOMES[outcome]}`);
    } else {
        await Threads.reopen(store, session, thread.key);
        context.notify("Reopened thread");
    }
}

async function findThread(
    context: ExtensionCommandContext,
    store: ReviewStore
): Promise<Note | null> {
    const { currentLine, file, hunkIndex } = context.selection;
    const threads =
        file == null
            ? []
            : Threads.at(store.notes(), {
                  hunk: hunkIndex,
                  patch: file.patch,
                  path: file.path,
                  position: currentLine,
              });
    // Hunk says when a note is selected, but not which one. From its line, pressing the key again is
    // clear.
    if (threads.length > 1 && isOnNote(context)) {
        await leaveNote(context);
        context.notify("Press it again for the note under this line");
        return null;
    }
    return pickThread(context, threads);
}

function isOnNote({ commands }: ExtensionCommandContext): boolean {
    return commands.isEnabled("hunk.review.replyToActiveNote");
}

async function leaveNote(context: ExtensionCommandContext) {
    for (let step = 0; step < STEP_LIMIT && isOnNote(context); step += 1) {
        context.commands.execute("hunk.review.stepUp");
        await new Promise((resolve) => setTimeout(resolve, FRAME_MS));
    }
}

async function pickThread(
    context: ExtensionCommandContext,
    threads: Note[]
): Promise<Note | null> {
    if (threads.length <= 1) {
        if (threads.length === 0) {
            context.notify("There's no note in this hunk");
        }
        return threads[0] ?? null;
    }
    const labels = threads.map(
        (note, index) =>
            `${index + 1}. ${note.resolved == null ? "" : `(${Notes.OUTCOMES[note.resolved.outcome]}) `}${labelOf(note)}`
    );
    const choice = await context.dialogs.select({
        options: labels,
        title: "Resolve or reopen which thread?",
    });
    return choice == null ? null : threads[labels.indexOf(choice)]!;
}
