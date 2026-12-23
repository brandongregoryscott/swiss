import { isEmpty } from "lodash-es";
import path from "node:path";
import type { PullRequestEdit } from "./pull-request-edit.js";
import type { ReviewComment } from "./review-comments.js";
import type { FileCluster } from "./review-store.js";
import type { Reviewer } from "./reviewers.js";
import { UserError } from "../../shared/errors.js";
import { CommandError, Exec } from "../../shared/exec.js";

type ReviewResult = {
    comments: ReviewComment[];
    fileClusters?: FileCluster[];
    pullRequestEdit?: PullRequestEdit;
    resolved?: number[];
    summary: string;
};

type ReviewerRunOptions = {
    directory: string;
    prompt: string;
    reviewer: Reviewer;
    schema: Record<string, unknown>;
    signal: AbortSignal;
};

type ClaudeOutput = {
    is_error: boolean;
    result?: string;
    structured_output?: ReviewResult;
    subtype: string;
};

const TIMEOUT_MS = 30 * 60 * 1000;

class ReviewerRun {
    static args(
        options: Omit<ReviewerRunOptions, "directory" | "prompt" | "signal">
    ): string[] {
        const { reviewer, schema } = options;
        const tools = reviewer.tools.join(",");
        return [
            "--print",
            "--output-format",
            "json",
            "--json-schema",
            JSON.stringify(schema),
            "--restricted",
            "--strict-mcp-config",
            "--tools",
            tools,
            "--allowedTools",
            tools,
            "--permission-mode",
            "dontAsk",
            "--no-session-persistence",
            ...(reviewer.model == null ? [] : ["--model", reviewer.model]),
            ...(reviewer.effort == null ? [] : ["--effort", reviewer.effort]),
            ...(reviewer.instructionsPath == null
                ? []
                : ["--add-dir", path.dirname(reviewer.instructionsPath)]),
        ];
    }

    static parse(output: string): ReviewResult {
        let parsed: ClaudeOutput;
        try {
            parsed = JSON.parse(output) as ClaudeOutput;
        } catch {
            throw new UserError("Claude Code didn't return JSON");
        }
        if (parsed.is_error || parsed.structured_output == null) {
            throw new UserError(
                parsed.result == null || isEmpty(parsed.result)
                    ? `Claude Code stopped without a review (${parsed.subtype})`
                    : parsed.result
            );
        }
        return parsed.structured_output;
    }

    static async start(options: ReviewerRunOptions): Promise<ReviewResult> {
        const output = await Exec.run("claude", ReviewerRun.args(options), {
            cwd: options.directory,
            input: options.prompt,
            okExitCodes: [1],
            signal: options.signal,
            timeoutMs: TIMEOUT_MS,
        });
        if (isEmpty(output)) {
            throw new CommandError("Claude Code exited without a review");
        }
        return ReviewerRun.parse(output);
    }
}

export type { ReviewResult };
export { ReviewerRun };
