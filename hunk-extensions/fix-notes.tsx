import type {
    ExtensionCommandContext,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import { isExternalFailure } from "../dist/shared/errors.js";
import { FixWorktrees } from "../dist/topics/hunk/fix-worktree.js";
import { Fix } from "../dist/topics/hunk/fix.js";
import { Notes } from "../dist/topics/hunk/notes.js";
import { HunkSession } from "../dist/topics/hunk/session.js";
import { countNotes, pickNotes } from "./pick-notes.tsx";

export function registerFixNotes(hunk: HunkExtensionAPI, store: ReviewStore) {
    let isStarting = false;

    hunk.registerCommand(
        { id: "fix-notes", key: "F", title: "Fix notes with Claude Code" },
        async (context) => {
            if (isStarting) {
                context.notify("Claude Code is already being opened");
                return;
            }
            isStarting = true;
            try {
                await fix(context, store);
            } catch (error) {
                if (!isExternalFailure(error)) {
                    throw error;
                }
                context.notify(error.message, "error");
            } finally {
                isStarting = false;
            }
        }
    );
}

async function fix(context: ExtensionCommandContext, store: ReviewStore) {
    const pullRequest = store.pullRequest();
    if (pullRequest == null) {
        return;
    }
    const { dialogs, notify } = context;
    const candidates = Fix.candidates(store.notes());
    if (candidates.length === 0) {
        notify("There are no notes to fix. Press c to add one");
        return;
    }
    // Before picking notes, so a pull request that can't be fixed here says so right away.
    const clone = await FixWorktrees.findClone(pullRequest);
    const worktree = await FixWorktrees.find(
        pullRequest,
        clone,
        store.worktreesDirectory
    );
    const notes = await pickNotes(context, {
        candidates,
        describe: ({ sentAt }) => (sentAt == null ? "" : "(sent) "),
        picked: candidates.filter(
            (note) => Notes.isYours(note) && note.sentAt == null
        ),
        title: "Which notes should Claude Code fix?",
    });
    if (notes == null) {
        return;
    }
    if (notes.length === 0) {
        notify("No notes were picked", "warning");
        return;
    }
    const { branch, changedFiles, directory, isNew } = worktree;
    const isConfirmed = await dialogs.confirm({
        body: [
            `${countNotes(notes)}, on ${branch} in ${isNew ? "a new worktree" : "your checkout"}:`,
            directory,
            ...(changedFiles === 0
                ? []
                : [
                      `It has ${changedFiles} uncommitted ${changedFiles === 1 ? "file" : "files"} already.`,
                  ]),
        ].join("\n"),
        confirmLabel: "Open",
        title: "Open Claude Code to fix these?",
    });
    if (!isConfirmed) {
        return;
    }
    notify("Opening Claude Code...");
    const session = await HunkSession.find(process.pid);
    await Fix.start({
        clone,
        notes,
        pullRequest,
        sessionId: session?.id ?? null,
        store,
        worktree,
    });
    notify(`Sent ${countNotes(notes)} to Claude Code in ${directory}`);
}
