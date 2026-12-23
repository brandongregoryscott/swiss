import { compact, isEmpty } from "lodash-es";
import type { FilePatch, Position, Side } from "./patch.js";
import type { UnplacedComment } from "./review-store.js";
import type { SessionComment } from "./session.js";
import { Patch } from "./patch.js";

type ReviewComment = {
    details?: string;
    file: string;
    line?: number;
    side?: Side;
    summary: string;
};

type PlacedComments = {
    placed: SessionComment[];
    unplaced: UnplacedComment[];
};

class ReviewComments {
    static place(
        reviewer: string,
        comments: ReviewComment[],
        files: FilePatch[]
    ): PlacedComments {
        const placed: SessionComment[] = [];
        const unplaced: UnplacedComment[] = [];
        for (const comment of comments) {
            const path = comment.file.replace(/^\.\//, "");
            const summary = comment.summary.trim();
            const details = comment.details?.trim() ?? "";
            const patch = files.find((file) => file.path === path)?.patch;
            const exact = patch == null ? null : exactPosition(patch, comment);
            const location =
                exact ?? (patch == null ? null : Patch.firstChange(patch));
            const missedLine =
                exact == null && comment.line != null
                    ? `About line ${comment.line}:`
                    : null;
            const allDetails = compact([missedLine, details]).join(
                missedLine == null ? "\n\n" : " "
            );
            const shared = {
                details: isEmpty(allDetails) ? null : allDetails,
                path,
                summary,
            };
            if (location == null) {
                unplaced.push(shared);
            } else {
                placed.push({ ...shared, author: reviewer, location });
            }
        }
        return { placed, unplaced };
    }
}

function exactPosition(patch: string, comment: ReviewComment): null | Position {
    if (comment.line == null) {
        return null;
    }
    const position = { line: comment.line, side: comment.side ?? "new" };
    return Patch.has(patch, position) ? position : null;
}

export type { ReviewComment };
export { ReviewComments };
