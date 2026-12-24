import { compact, isEmpty, isEqual, partition } from "lodash-es";
import type {
    PullRequestReview,
    PullRequestReviewEvent,
} from "../../shared/git/github.js";
import type { Note } from "./notes.js";
import type { ReviewedPullRequest, ReviewStore } from "./review-store.js";
import { UserError } from "../../shared/errors.js";
import { GitHub } from "../../shared/git/github.js";
import { Patch } from "./patch.js";

type SubmissionOptions = {
    body: string;
    event: PullRequestReviewEvent;
    notes: Note[];
    pullRequest: ReviewedPullRequest;
    store: ReviewStore;
};

// Posting a review to GitHub from the notes saved here.
class Submission {
    // Notes that can be posted, yours first.
    static candidates(notes: Note[]): Note[] {
        const postable = notes.filter(
            ({ path, postedAt, status }) =>
                status === "placed" && path != null && postedAt == null
        );
        return partition(postable, Submission.isYours).flat();
    }

    // A reply is left out until you pick it, since it answers a reviewer only you can see.
    static isYours(note: Note): boolean {
        return note.source === "user" && note.parentKey == null;
    }

    static async post(options: SubmissionOptions): Promise<void> {
        const { body, event, notes, pullRequest, store } = options;
        const { headSha, number, repo } = pullRequest;
        const saved = store.notes();
        const isSame = notes.every((note) => {
            const current = saved.find(({ key }) => key === note.key);
            return (
                current != null &&
                current.postedAt == null &&
                isEqual(content(current), content(note))
            );
        });
        if (!isSame) {
            throw new UserError(
                "Those notes changed while you were choosing, so nothing was posted. Try again"
            );
        }
        if ((await GitHub.pullRequestHead(repo, number)) !== headSha) {
            throw new UserError(
                "New commits were pushed, so nothing was posted. Quit and open the review again; your notes move with their code"
            );
        }
        const review = Submission.review(notes, store);
        await GitHub.createReview(repo, number, {
            body: compact([body.trim(), review.body]).join("\n\n"),
            comments: review.comments,
            commitSha: headSha,
            event,
        });
        const posted = new Set(notes.map(({ key }) => key));
        const postedAt = new Date().toISOString();
        store.updateNotes((current) =>
            current.map((note) =>
                posted.has(note.key) ? { ...note, postedAt } : note
            )
        );
    }

    // GitHub refuses the whole review if one comment is on a line outside its diff, like context
    // you expanded in Hunk, so those go in the body.
    static review(
        notes: Note[],
        store: ReviewStore
    ): Pick<PullRequestReview, "body" | "comments"> {
        const files = store.files();
        const saved = store.notes();
        const [inline, rest] = partition(notes, ({ line, path, side }) => {
            const patch = files.find((file) => file.path === path)?.patch;
            return patch != null && Patch.has(patch, { line, side });
        });
        return {
            body: rest
                .map(
                    (note) =>
                        `**${note.path!}:${note.line}**\n\n${text(note, saved)}`
                )
                .join("\n\n"),
            comments: inline.map((note) => ({
                body: text(note, saved),
                line: note.line,
                path: note.path!,
                side: note.side,
            })),
        };
    }
}

function content(note: Note): Array<null | number | string> {
    return [note.path, note.line, note.side, note.summary, note.details];
}

function text(note: Note, notes: Note[]): string {
    const parent = notes.find(({ key }) => key === note.parentKey);
    return compact([
        parent == null ? null : quote(parent),
        note.summary,
        note.details,
    ]).join("\n\n");
}

function quote(note: Note): string {
    return compact([note.summary, note.details])
        .join("\n\n")
        .split("\n")
        .map((line) => (isEmpty(line) ? ">" : `> ${line}`))
        .join("\n");
}

export { Submission };
