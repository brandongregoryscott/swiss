import { compact, isEmpty, isEqual, partition, some } from "lodash-es";
import type {
    PullRequestReview,
    PullRequestReviewEvent,
} from "../../shared/git/github.js";
import type { Note } from "./notes.js";
import type { ReviewedPullRequest, ReviewStore } from "./review-store.js";
import { UserError } from "../../shared/errors.js";
import { GitHub } from "../../shared/git/github.js";
import { Notes } from "./notes.js";
import { Patch } from "./patch.js";
import { Reviewers } from "./reviewers.js";

type Prefixes = Map<string, null | string>;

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
        const postable = Notes.open(notes).filter(
            ({ author, path, postedAt, status }) =>
                status === "placed" &&
                path != null &&
                postedAt == null &&
                author !== Notes.FIXER
        );
        return partition(postable, Notes.isYours).flat();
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
        const prefixes = await commentPrefixes(saved);
        const review = Submission.review(notes, store, prefixes);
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
        store.clearSelection();
    }

    // GitHub refuses the whole review if one comment is on a line outside its diff, like context
    // you expanded in Hunk, so those go in the body.
    static review(
        notes: Note[],
        store: ReviewStore,
        prefixes: Prefixes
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
                        `**${note.path!}:${note.line}**\n\n${text(note, saved, prefixes)}`
                )
                .join("\n\n"),
            comments: inline.map((note) => ({
                body: text(note, saved, prefixes),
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

async function commentPrefixes(notes: Note[]): Promise<Prefixes> {
    if (!some(notes, { source: "agent" })) {
        return new Map();
    }
    const reviewers = await Reviewers.list();
    return new Map(
        reviewers.map(({ commentPrefix, name }) => [name, commentPrefix])
    );
}

function prefixed(note: Note, prefixes: Prefixes): string {
    const body = compact([note.summary, note.details]).join("\n\n");
    const prefix =
        note.source === "agent" ? prefixes.get(note.author) : undefined;
    if (prefix == null) {
        return body;
    }
    const unprefixed = body.startsWith(prefix)
        ? body.slice(prefix.length).trimStart()
        : body;
    return `${prefix}\n\n${unprefixed}`;
}

function text(note: Note, notes: Note[], prefixes: Prefixes): string {
    const parent = notes.find(({ key }) => key === note.parentKey);
    return compact([
        parent == null ? null : quote(prefixed(parent, prefixes)),
        prefixed(note, prefixes),
    ]).join("\n\n");
}

function quote(body: string): string {
    return body
        .split("\n")
        .map((line) => (isEmpty(line) ? ">" : `> ${line}`))
        .join("\n");
}

export { Submission };
