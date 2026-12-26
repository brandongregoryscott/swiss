import type {
    ExtensionCommandContext,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import type { Note } from "../dist/topics/hunk/notes.js";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import type { Pick } from "./pick.tsx";
import { isExternalFailure } from "../dist/shared/errors.js";
import { Text } from "../dist/shared/text.js";
import { FixWorktrees } from "../dist/topics/hunk/fix-worktree.js";
import { Fix } from "../dist/topics/hunk/fix.js";
import { HunkSession } from "../dist/topics/hunk/session.js";
import { countNotes, labelOf } from "./pick.tsx";

export function registerFixNotes(
    hunk: HunkExtensionAPI,
    store: ReviewStore,
    pick: Pick
) {
    let isSending = false;

    async function send(context: ExtensionCommandContext, action: typeof fix) {
        if (isSending) {
            context.notify("Notes are already being sent");
            return;
        }
        isSending = true;
        try {
            await action(context, store, pick);
        } catch (error) {
            if (!isExternalFailure(error)) {
                throw error;
            }
            context.notify(error.message, "error");
        } finally {
            isSending = false;
        }
    }

    hunk.registerCommand(
        { id: "fix-notes", key: "F", title: "Fix notes with Claude Code" },
        (context) => send(context, fix)
    );

    hunk.registerCommand(
        { id: "copy-notes", key: "P", title: "Copy notes for a running agent" },
        (context) => send(context, copy)
    );
}

async function fix(
    context: ExtensionCommandContext,
    store: ReviewStore,
    pick: Pick
) {
    const pullRequest = store.pullRequest();
    if (pullRequest == null || !hasCandidates(context, store)) {
        return;
    }
    const { notify } = context;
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
    const notes = await pickNotes(context, store, pick, {
        confirm: "open Claude Code",
        subtitle: `On ${branch}, in ${isNew ? "a new worktree" : "your checkout"}${changes}: ${Text.displayPath(directory)}`,
        title: "Fix with Claude Code",
    });
    if (notes == null) {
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

// Needs no clone: the agent it's pasted into has its own checkout.
async function copy(
    context: ExtensionCommandContext,
    store: ReviewStore,
    pick: Pick
) {
    const pullRequest = store.pullRequest();
    if (pullRequest == null || !hasCandidates(context, store)) {
        return;
    }
    const notes = await pickNotes(context, store, pick, {
        confirm: "copy",
        subtitle: `To paste into an agent that has ${pullRequest.branch} checked out`,
        title: "Copy for a running agent",
    });
    if (notes == null) {
        return;
    }
    const session = await HunkSession.find(process.pid);
    await Fix.copy({
        notes,
        pullRequest,
        sessionId: session?.id ?? null,
        store,
    });
    context.notify(`Copied ${countNotes(notes)}. Paste into a running agent`);
}

function hasCandidates(
    { notify }: ExtensionCommandContext,
    store: ReviewStore
): boolean {
    if (Fix.candidates(store.notes()).length > 0) {
        return true;
    }
    notify("There are no notes to fix. Press c to add one");
    return false;
}

// Null when it's cancelled or nothing is ticked.
async function pickNotes(
    context: ExtensionCommandContext,
    store: ReviewStore,
    pick: Pick,
    text: { confirm: string; subtitle: string; title: string }
): Promise<Note[] | null> {
    const saved = store.notes();
    const candidates = Fix.candidates(saved);
    const notes = await pick(context, {
        ...text,
        candidates,
        label: (note) =>
            `${Fix.isSent(saved, note) ? "(sent) " : ""}${labelOf(note)}`,
        ticked: candidates.filter((note) => !Fix.isSent(saved, note)),
    });
    if (notes?.length === 0) {
        context.notify("No notes were picked", "warning");
        return null;
    }
    return notes;
}
