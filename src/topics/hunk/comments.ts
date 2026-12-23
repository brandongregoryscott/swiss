import { first } from "lodash-es";
import type { ReviewFindings } from "./sidecar.js";

type FocusPoint = {
    endLine?: number;
    file: string;
    line?: number;
    reason: string;
};

// A Hunk review comment, as `hunk session comment apply --stdin` takes it.
type Comment = {
    author: string;
    filePath: string;
    hunk?: number;
    newLine?: number;
    rationale?: string;
    summary: string;
};

type CommentBatch = {
    comments: Comment[];
    // Why an item wasn't turned into a comment, like a file outside the loaded Hunk diff.
    skipped: string[];
};

type BuildCommentsOptions = {
    author: string;
    findings: ReviewFindings;
    focusPoints: FocusPoint[];
    knownFiles: Set<string>;
};

class Comments {
    // Turns one review source's findings and focus points into Hunk comments, tagged with
    // author, skipping anything whose file isn't in the loaded Hunk diff.
    static build(options: BuildCommentsOptions): CommentBatch {
        const { author, findings, focusPoints, knownFiles } = options;
        const comments: Comment[] = [];
        const skipped: string[] = [];

        const firstKnownFile = first([...knownFiles]);
        if (findings.summary != null && firstKnownFile != null) {
            comments.push({
                author,
                filePath: firstKnownFile,
                hunk: 1,
                rationale: findings.summary,
                summary: "Review summary",
            });
        }

        for (const cluster of findings.fileClusters ?? []) {
            for (const file of cluster.files) {
                if (!knownFiles.has(file)) {
                    skipped.push(
                        `cluster "${cluster.label}": ${file} (not in the loaded Hunk diff)`
                    );
                    continue;
                }
                comments.push({
                    author,
                    filePath: file,
                    hunk: 1,
                    rationale: cluster.reason,
                    summary: `[cluster] ${cluster.label}`,
                });
            }
        }

        for (const point of focusPoints) {
            if (!knownFiles.has(point.file)) {
                skipped.push(
                    `focus point in ${point.file} (not in the loaded Hunk diff)`
                );
                continue;
            }
            const comment: Comment = {
                author,
                filePath: point.file,
                summary: point.reason,
            };
            if (point.line != null) {
                comment.newLine = point.line;
                if (point.endLine != null && point.endLine !== point.line) {
                    comment.rationale = `Flagged range: lines ${point.line}-${point.endLine}.`;
                }
            } else {
                comment.hunk = 1;
            }
            comments.push(comment);
        }

        return { comments, skipped };
    }
}

export type { BuildCommentsOptions, Comment, CommentBatch, FocusPoint };
export { Comments };
