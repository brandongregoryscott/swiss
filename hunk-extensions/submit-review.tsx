import type {
    ExtensionCommandContext,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import type { PullRequestReviewEvent } from "../dist/shared/git/github.js";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import type { Pick } from "./pick.tsx";
import { isExternalFailure } from "../dist/shared/errors.js";
import { Notes } from "../dist/topics/hunk/notes.js";
import { Submission } from "../dist/topics/hunk/submission.js";
import { countNotes, labelOf, pickNotes } from "./pick.tsx";

// In the order GitHub lists them.
const EVENTS: Record<string, PullRequestReviewEvent> = {
    Comment: "COMMENT",
    Approve: "APPROVE",
    "Request changes": "REQUEST_CHANGES",
};

export function registerSubmitReview(
    hunk: HunkExtensionAPI,
    store: ReviewStore,
    pick: Pick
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
                await submit(context, store, pick);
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

async function submit(
    context: ExtensionCommandContext,
    store: ReviewStore,
    pick: Pick
) {
    const pullRequest = store.pullRequest();
    const { dialogs, notify } = context;
    if (pullRequest == null) {
        notify(
            "This branch is being reviewed without a pull request, so there's nowhere to post"
        );
        return;
    }
    const candidates = Submission.candidates(store.notes());
    const notes = await pickNotes(context, store, pick, {
        candidates,
        confirm: "continue",
        isTickedByDefault: Notes.isYours,
        label: labelOf,
        title: "Post to GitHub",
    });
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
        body: `${verdict} on ${repo.owner}/${repo.name}#${number} with ${countNotes(notes)}.`,
        confirmLabel: "Submit",
        title: "Submit review to GitHub?",
    });
    if (!isConfirmed) {
        return;
    }
    notify("Submitting review...");
    await Submission.post({ body, event, notes, pullRequest, store });
    notify(`Submitted review with ${countNotes(notes)}`);
}
