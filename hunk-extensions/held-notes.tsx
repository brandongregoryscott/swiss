import type { HunkExtensionAPI } from "hunkdiff/extension";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import { isExternalFailure } from "../dist/shared/errors.js";
import { Notes } from "../dist/topics/hunk/notes.js";
import { HunkSession } from "../dist/topics/hunk/session.js";
import { Threads } from "../dist/topics/hunk/threads.js";

const POLL_MS = 1000;

// Puts reviewers' comments in Hunk once their files are showing, since Hunk refuses a whole batch
// of comments when one is on a file that isn't.
export function registerHeldNotes(hunk: HunkExtensionAPI, store: ReviewStore) {
    let checked: null | string = null;
    let isAdding = false;
    let notify: (message: string, type?: "warning") => void = () => {};
    let reported: null | string = null;
    let showing: ReadonlySet<string> = new Set();
    let timer: ReturnType<typeof setInterval> | undefined;

    async function add() {
        const version = store.version();
        if (isAdding || checked === version || !store.isReady()) {
            return;
        }
        isAdding = true;
        try {
            const notes = store.notes();
            const held = Notes.held(notes, showing);
            if (held.length > 0) {
                const session = await HunkSession.find(process.pid);
                if (session == null) {
                    return;
                }
                await Threads.add(session, { notes, shown: held });
                const keys = new Set(held.map(({ key }) => key));
                store.updateNotes((saved) => Notes.release(saved, keys));
            }
            // Only now, so a failure or a change since is tried again.
            checked = version;
            reported = null;
        } catch (error) {
            if (!isExternalFailure(error)) {
                throw error;
            }
            // Moving to another cluster partway through also ends up here, and the next try works.
            if (reported === "once") {
                notify(
                    `Some comments aren't showing yet, but they're saved: ${error.message}`,
                    "warning"
                );
            }
            reported = reported == null ? "once" : "told";
        } finally {
            isAdding = false;
        }
    }

    hunk.on("changeset_loaded", ({ changeset }, context) => {
        notify = context.notify;
        showing = new Set(changeset.files.map(({ path }) => path));
        checked = null;
        timer ??= setInterval(() => void add(), POLL_MS);
    });

    hunk.on("shutdown", () => clearInterval(timer));
}
