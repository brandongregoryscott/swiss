import type {
    ExtensionCommandContext,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import type { PullRequestReviewEvent } from "../dist/shared/git/github.js";
import type { Note } from "../dist/topics/hunk/notes.js";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import { isExternalFailure } from "../dist/shared/errors.js";
import { Submission } from "../dist/topics/hunk/submission.js";

// In the order GitHub lists them.
const EVENTS: Record<string, PullRequestReviewEvent> = {
    Comment: "COMMENT",
    Approve: "APPROVE",
    "Request changes": "REQUEST_CHANGES",
};

export function registerSubmitReview(
    hunk: HunkExtensionAPI,
    store: ReviewStore
) {
    let isSubmitting = false;

    hunk.registerCommand(
        { id: "submit-review", key: "S", title: "Submit review to GitHub" },
        async (context) => {
            if (isSubmitting) {
                context.notify("A review is already being submitted");
                return;
            }
            isSubmitting = true;
            try {
                await submit(context, store);
            } catch (error) {
                if (!isExternalFailure(error)) {
                    throw error;
                }
                context.notify(error.message, "error");
            } finally {
                isSubmitting = false;
            }
        }
    );
}

async function submit(context: ExtensionCommandContext, store: ReviewStore) {
    const pullRequest = store.pullRequest();
    if (pullRequest == null) {
        return;
    }
    const { dialogs, notify } = context;
    const notes = await pickNotes(
        context,
        Submission.candidates(store.notes())
    );
    if (notes == null) {
        return;
    }
    // GitHub doesn't let you approve or request changes on your own pull request.
    const verdict = pullRequest.isYours
        ? "Comment"
        : await dialogs.select({
              options: Object.keys(EVENTS),
              title: "Submit review as",
          });
    if (verdict == null) {
        return;
    }
    const event = EVENTS[verdict]!;
    const body = await dialogs.input({
        placeholder: "Leave a comment",
        title: `${verdict}: overall comment`,
    });
    if (body == null) {
        return;
    }
    if (event === "REQUEST_CHANGES" && body.trim() === "") {
        notify("GitHub needs an overall comment to request changes", "warning");
        return;
    }
    if (event === "COMMENT" && body.trim() === "" && notes.length === 0) {
        notify("There's nothing to post", "warning");
        return;
    }
    const { number, repo } = pullRequest;
    const isConfirmed = await dialogs.confirm({
        body: `${verdict} on ${repo.owner}/${repo.name}#${number} with ${countOf(notes)}.`,
        confirmLabel: "Submit",
        title: "Submit review to GitHub?",
    });
    if (!isConfirmed) {
        return;
    }
    notify("Submitting review...");
    await Submission.post({ body, event, notes, pullRequest, store });
    notify(`Submitted review with ${countOf(notes)}`);
}

// Hunk's dialogs only take one choice, so this asks again after each note is picked or dropped.
async function pickNotes(
    context: ExtensionCommandContext,
    candidates: Note[]
): Promise<Note[] | null> {
    if (candidates.length === 0) {
        return [];
    }
    let picked = candidates.filter(Submission.isYours);
    while (true) {
        const done = `Continue with ${countOf(picked)}`;
        const labels = candidates.map(
            (note, index) =>
                `${picked.includes(note) ? "[x]" : "[ ]"} ${index + 1}. ${labelOf(note)}`
        );
        const choice = await context.dialogs.select({
            options: [done, ...labels],
            title: "Which notes should be posted?",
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

function labelOf({ author, line, path, source, summary }: Note): string {
    const name = path!.slice(path!.lastIndexOf("/") + 1);
    return `${source === "user" ? "you" : author} ${name}:${line} ${summary.replace(/\s+/g, " ")}`;
}

function countOf(notes: Note[]): string {
    return notes.length === 0
        ? "no comments"
        : `${notes.length} ${notes.length === 1 ? "comment" : "comments"}`;
}
