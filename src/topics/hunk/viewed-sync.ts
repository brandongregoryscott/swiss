import { isEmpty } from "lodash-es";
import type { ReviewedPullRequest, ReviewStore } from "./review-store.js";
import type { ViewedFiles } from "./viewed-files.js";
import { isExternalFailure } from "../../shared/errors.js";
import { GitHub } from "../../shared/git/github.js";

type ViewedSyncOptions = {
    onChange: () => void;
    onProblem: (message: string) => void;
    pullRequest: ReviewedPullRequest;
    store: ReviewStore;
};

const MOVED =
    "New commits were pushed, so viewed files aren't syncing with GitHub. Quit and open the review again to see them.";

// Keeps the files you've viewed the same in Hunk and on GitHub, one request at a time so a mark
// and its undo can't arrive out of order.
class ViewedSync {
    readonly #options: ViewedSyncOptions;
    #isRequested = false;
    #reported: null | string = null;
    #running: null | Promise<void> = null;
    #viewed: null | ViewedFiles = null;

    constructor(options: ViewedSyncOptions) {
        this.#options = options;
    }

    // Sends marks that hadn't reached GitHub when Hunk closed.
    static async flush(
        store: ReviewStore,
        pullRequest: ReviewedPullRequest
    ): Promise<void> {
        const { headSha, pending } = store.viewed();
        if (isEmpty(pending) || headSha !== pullRequest.headSha) {
            return;
        }
        const { number, repo } = pullRequest;
        const remote = await GitHub.viewedFiles(repo, number);
        if (remote.headSha !== headSha) {
            return;
        }
        const pushes = Object.entries(pending)
            .map(([path, isViewed]) => ({ isViewed, path }))
            .filter(
                ({ isViewed, path }) =>
                    remote.states.has(path) &&
                    isViewed !== (remote.states.get(path) === "VIEWED")
            );
        await GitHub.setFilesViewed(repo, remote.id, pushes);
        store.saveViewed({ ...store.viewed(), pending: {} });
    }

    request(viewed: ViewedFiles): Promise<void> {
        this.#viewed = viewed;
        this.#isRequested = true;
        this.#running ??= this.#run().finally(() => {
            this.#running = null;
        });
        return this.#running;
    }

    #report(message: string): void {
        if (this.#reported !== message) {
            this.#reported = message;
            this.#options.onProblem(message);
        }
    }

    async #run(): Promise<void> {
        while (this.#isRequested) {
            this.#isRequested = false;
            try {
                await this.#sync(this.#viewed!);
            } catch (error) {
                if (!isExternalFailure(error)) {
                    throw error;
                }
                this.#report(
                    `Viewed files are saved here but didn't sync with GitHub: ${error.message}`
                );
            }
        }
    }

    async #sync(viewed: ViewedFiles): Promise<void> {
        const { onChange, pullRequest, store } = this.#options;
        const { headSha, number, repo } = pullRequest;
        const remote = await GitHub.viewedFiles(repo, number);
        if (viewed !== this.#viewed) {
            return;
        }
        if (remote.headSha !== headSha) {
            this.#report(MOVED);
            return;
        }
        const pushes = viewed.reconcile(remote.states);
        store.saveViewed(viewed.state());
        onChange();
        await GitHub.setFilesViewed(repo, remote.id, pushes);
        viewed.confirm(pushes);
        if (viewed === this.#viewed) {
            store.saveViewed(viewed.state());
        }
        this.#reported = null;
    }
}

export { ViewedSync };
