import { isEmpty } from "lodash-es";
import { realpathSync } from "node:fs";
import type { FocusPoint } from "./comments.js";
import type { ReviewFindings } from "./sidecar.js";
import { UserError } from "../../shared/errors.js";

type BootstrapsRepo = {
    id: string;
    name: string;
    rootPath: string;
};

type ContextReviewAgent = {
    failure?: { message: string };
    id: string;
    state: string;
    stateDetail?: string;
    taskId: string;
};

type ContextReviewSession = {
    fileClusters?: ReviewFindings["fileClusters"];
    focusPoints?: FocusPoint[];
    summary?: string;
};

type ContextReviewView = {
    agent: ContextReviewAgent;
    session: ContextReviewSession;
};

type RunOptions = {
    baseUrl: string;
    force: boolean;
    log?: (message: string) => void;
    prNumber: number;
    repoPath: string;
    timeoutSeconds: number;
};

type RunResult = {
    findings: ReviewFindings;
    focusPoints: FocusPoint[];
    repo: BootstrapsRepo;
};

const POLL_INTERVAL_MS = 4000;

class ContextReview {
    static async fetch(
        baseUrl: string,
        repoId: string,
        prNumber: number
    ): Promise<ContextReviewView | null> {
        const response = await globalThis.fetch(
            `${baseUrl}/api/pulls/${repoId}/${prNumber}/context-review`
        );
        if (response.status === 204) {
            return null;
        }
        if (!response.ok) {
            throw new UserError(
                `GET context-review failed: ${response.status}`
            );
        }
        return (await response.json()) as ContextReviewView;
    }

    static async resolveRepo(
        baseUrl: string,
        repoPath: string
    ): Promise<BootstrapsRepo> {
        const response = await globalThis.fetch(`${baseUrl}/api/repos`);
        if (!response.ok) {
            throw new UserError(`GET /api/repos failed: ${response.status}`);
        }
        const repos = (await response.json()) as BootstrapsRepo[];
        const match = repos.find((repo) => {
            try {
                return realpathSync(repo.rootPath) === repoPath;
            } catch {
                return false;
            }
        });
        if (match == null) {
            throw new UserError(
                `No bootstraps repo registered at ${repoPath}. Add it first in the bootstraps web UI, or: curl -X POST ${baseUrl}/api/repos -H 'Content-Type: application/json' -d '{"rootPath":"${repoPath}"}'`
            );
        }
        return match;
    }

    static async run(options: RunOptions): Promise<RunResult> {
        const repo = await ContextReview.resolveRepo(
            options.baseUrl,
            options.repoPath
        );
        await ContextReview.start(
            options.baseUrl,
            repo.id,
            options.prNumber,
            options.force
        );
        const session = await ContextReview.waitForAgent(
            options.baseUrl,
            repo.id,
            options.prNumber,
            options.timeoutSeconds,
            options.log
        );
        if (
            session.summary == null &&
            (session.focusPoints?.length ?? 0) === 0 &&
            (session.fileClusters?.length ?? 0) === 0
        ) {
            throw new UserError(
                "Context review finished with nothing to show."
            );
        }
        return {
            findings: {
                fileClusters: session.fileClusters,
                summary: session.summary,
            },
            focusPoints: session.focusPoints ?? [],
            repo,
        };
    }

    static async start(
        baseUrl: string,
        repoId: string,
        prNumber: number,
        force: boolean
    ): Promise<void> {
        const url = `${baseUrl}/api/pulls/${repoId}/${prNumber}/context-review${force ? "?force=true" : ""}`;
        const response = await globalThis.fetch(url, { method: "POST" });
        if (!response.ok) {
            const body = await response.text().catch(() => "");
            throw new UserError(
                `Could not start context review (${response.status}): ${body}`
            );
        }
    }

    static async waitForAgent(
        baseUrl: string,
        repoId: string,
        prNumber: number,
        timeoutSeconds: number,
        log?: (message: string) => void
    ): Promise<ContextReviewSession> {
        const deadline = Date.now() + timeoutSeconds * 1000;
        let lastState: null | string = null;
        while (Date.now() < deadline) {
            const view = await ContextReview.fetch(baseUrl, repoId, prNumber);
            const state = view?.agent.state;
            if (state !== lastState) {
                const stateDetail = view?.agent.stateDetail;
                log?.(
                    `agent: ${state}${!isEmpty(stateDetail) ? ` (${stateDetail})` : ""}`
                );
                lastState = state ?? null;
            }
            if (state === "awaiting_permission") {
                throw new UserError(
                    `The context-review agent is waiting on a permission grant in bootstraps (task ${view!.agent.taskId}, agent ${view!.agent.id}). Open the task in the web UI, grant it, then re-run this command.`
                );
            }
            if (state === "error") {
                throw new UserError(
                    `The context-review agent errored: ${view!.agent.failure?.message ?? "see bootstraps for detail"}`
                );
            }
            if (state === "idle" || state === "closed") {
                return view!.session;
            }
            await new Promise((resolve) =>
                setTimeout(resolve, POLL_INTERVAL_MS)
            );
        }
        throw new UserError(
            `Timed out after ${timeoutSeconds}s waiting for the context-review agent.`
        );
    }
}

export type { BootstrapsRepo, RunOptions, RunResult };
export { ContextReview };
