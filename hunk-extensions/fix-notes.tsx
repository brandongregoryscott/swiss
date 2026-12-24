import type {
    ExtensionCommandContext,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import type { PickNotes } from "./pick-notes.tsx";
import { isExternalFailure } from "../dist/shared/errors.js";
import { Text } from "../dist/shared/text.js";
import { FixWorktrees } from "../dist/topics/hunk/fix-worktree.js";
import { Fix } from "../dist/topics/hunk/fix.js";
import { HunkSession } from "../dist/topics/hunk/session.js";
import { countNotes } from "./pick-notes.tsx";

export function registerFixNotes(
    hunk: HunkExtensionAPI,
    store: ReviewStore,
    pickNotes: PickNotes
) {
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
                await fix(context, store, pickNotes);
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

async function fix(
    context: ExtensionCommandContext,
    store: ReviewStore,
    pickNotes: PickNotes
) {
    const pullRequest = store.pullRequest();
    if (pullRequest == null) {
        return;
    }
    const { notify } = context;
    const saved = store.notes();
    const candidates = Fix.candidates(saved);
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
    const { branch, changedFiles, directory, isNew } = worktree;
    const changes =
        changedFiles === 0
            ? ""
            : `, which has ${changedFiles} uncommitted ${changedFiles === 1 ? "file" : "files"}`;
    const notes = await pickNotes(context, {
        candidates,
        confirm: "open Claude Code",
        describe: (note) => (Fix.isSent(saved, note) ? "(sent) " : ""),
        subtitle: `On ${branch}, in ${isNew ? "a new worktree" : "your checkout"}${changes}: ${Text.displayPath(directory)}`,
        ticked: candidates.filter((note) => !Fix.isSent(saved, note)),
        title: "Fix with Claude Code",
    });
    if (notes == null) {
        return;
    }
    if (notes.length === 0) {
        notify("No notes were picked", "warning");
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
    notify(
        `Sent ${countNotes(notes)} to Claude Code in ${Text.displayPath(directory)}`
    );
}
