import { isArray, sortBy, union, without } from "lodash-es";
import {
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import path from "node:path";
import type { GitHubRepo } from "../../shared/git/github.js";
import type { Note } from "./notes.js";
import type { FilePatch } from "./patch.js";
import type { SavedSelection } from "./selection.js";

type FileCluster = {
    files: string[];
    label: string;
    reason: string;
};

type UnplacedComment = {
    details: null | string;
    path: string;
    summary: string;
};

type ReportStatus = "done" | "failed" | "running" | "stopped";

type ReviewReport = {
    error: null | string;
    fileClusters: FileCluster[];
    headSha: null | string;
    reviewer: string;
    status: ReportStatus;
    summary: null | string;
    unplaced: UnplacedComment[];
};

// What's being reviewed, as it was when the review was opened.
type ReviewedBranch = {
    branch: string;
    // Directories that may be clones of the repo.
    clones: string[];
    headSha: string;
    // Its branch is in another repo.
    isFork: boolean;
    // Null when it's reviewed from a clone, without a pull request.
    number: null | number;
    repo: GitHubRepo;
    title: null | string;
};

type ReviewedPullRequest = {
    isYours: boolean;
    number: number;
    title: string;
} & ReviewedBranch;

type ViewedMark = {
    hash: string;
    hunks: string[];
    isChanged?: boolean;
    isPartial?: boolean;
};

type ViewedState = {
    // The commit the pending marks were made on.
    headSha: null | string;
    marks: Record<string, ViewedMark>;
    // Whether each file was marked or unmarked, for changes GitHub hasn't confirmed.
    pending: Record<string, boolean>;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const UNUSED_DAYS = 30;

class ReviewStore {
    readonly directory: string;

    static readonly ENVIRONMENT_VARIABLE = "SWISS_HUNK_REVIEW";

    constructor(directory: string) {
        this.directory = directory;
    }

    static forBranch(
        dataDir: string,
        repo: GitHubRepo,
        branch: string,
        base: null | string = null
    ): ReviewStore {
        // Encoded so fix/a and fix-a don't share one. Each base has its own, since a narrower diff
        // would drop reviewers' notes on the rest.
        return openStore(dataDir, repo, [
            "branch",
            encodeURIComponent(branch),
            ...(base == null ? [] : ["base", encodeURIComponent(base)]),
        ]);
    }

    static forPullRequest(
        dataDir: string,
        repo: GitHubRepo,
        number: number
    ): ReviewStore {
        return openStore(dataDir, repo, [String(number)]);
    }

    static prune(dataDir: string, now = Date.now()): void {
        const reviews = reviewsDirectory(dataDir);
        for (const name of listDirectory(reviews)) {
            const store = new ReviewStore(path.join(reviews, name));
            const isUnused =
                now - store.lastUsed() > UNUSED_DAYS * DAY_MS &&
                !store.notes().some(({ source }) => source === "user");
            if (isUnused) {
                rmSync(store.directory, { force: true, recursive: true });
            }
        }
    }

    // Beside the reviews rather than in one, so it outlives a review that's deleted.
    get worktreesDirectory(): string {
        return path.resolve(this.directory, "../../hunk-worktrees");
    }

    clearPid(): void {
        rmSync(path.join(this.directory, "pid"), { force: true });
    }

    clearReady(): void {
        rmSync(path.join(this.directory, "ready"), { force: true });
    }

    clearSelection(): void {
        rmSync(path.join(this.directory, "selection.json"), { force: true });
    }

    files(): FilePatch[] {
        return this.#readList("files.json");
    }

    // Whether the diff has been read and saved notes put back, which both need every file showing.
    isReady(): boolean {
        return readIfExists(path.join(this.directory, "ready")) != null;
    }

    lastUsed(): number {
        return Math.max(
            modifiedAt(this.directory),
            modifiedAt(path.join(this.directory, "pid"))
        );
    }

    markReady(): void {
        this.#write("ready", "");
    }

    notes(): Note[] {
        return this.#readList("notes.json");
    }

    pid(): null | number {
        const text = readIfExists(path.join(this.directory, "pid"));
        return text == null ? null : Number(text);
    }

    // Null when there's no pull request, so nothing on GitHub to post to or sync with.
    pullRequest(): null | ReviewedPullRequest {
        const reviewed = this.reviewed();
        return reviewed?.number == null
            ? null
            : (reviewed as ReviewedPullRequest);
    }

    reports(): ReviewReport[] {
        return this.#readList("reports.json");
    }

    // The reviewers asked for from Hunk that haven't been started. Hunk asks and swiss starts them,
    // so they're stopped and cleaned up like the ones named on the command line.
    requestedReviewers(): string[] {
        return this.#readList("requests.json");
    }

    requestReviewers(names: string[]): void {
        this.#write(
            "requests.json",
            JSON.stringify(union(this.requestedReviewers(), names))
        );
    }

    reviewed(): null | ReviewedBranch {
        const text = readIfExists(
            path.join(this.directory, "pull-request.json")
        );
        return text == null ? null : (JSON.parse(text) as ReviewedBranch);
    }

    saveFiles(files: FilePatch[]): void {
        this.#write("files.json", JSON.stringify(files));
    }

    savePid(pid: number): void {
        this.#write("pid", String(pid));
    }

    saveReviewed(reviewed: ReviewedBranch | ReviewedPullRequest): void {
        this.#write("pull-request.json", JSON.stringify(reviewed, null, 2));
    }

    saveSelection(selection: SavedSelection): void {
        this.#write("selection.json", JSON.stringify(selection));
    }

    saveViewed(viewed: ViewedState): void {
        this.#write("viewed.json", JSON.stringify(viewed, null, 2));
    }

    selection(): SavedSelection {
        const text = readIfExists(path.join(this.directory, "selection.json"));
        return text == null ? {} : (JSON.parse(text) as SavedSelection);
    }

    stopReports(): void {
        for (const { reviewer, status } of this.reports()) {
            if (status === "running") {
                this.updateReport(reviewer, { status: "stopped" });
            }
        }
    }

    takeRequestedReviewers(): string[] {
        const names = this.requestedReviewers();
        rmSync(path.join(this.directory, "requests.json"), { force: true });
        return names;
    }

    updateNotes(update: (notes: Note[]) => Note[]): Note[] {
        const notes = update(this.notes());
        this.#write("notes.json", JSON.stringify(notes, null, 2));
        return notes;
    }

    updateReport(reviewer: string, fields: Partial<ReviewReport>): void {
        const reports = this.reports();
        const existing = reports.find((report) => report.reviewer === reviewer);
        const report: ReviewReport = {
            error: null,
            fileClusters: [],
            headSha: null,
            status: "running",
            summary: null,
            unplaced: [],
            ...existing,
            ...fields,
            reviewer,
        };
        this.#write(
            "reports.json",
            JSON.stringify(
                sortBy([...without(reports, existing), report], "reviewer"),
                null,
                2
            )
        );
    }

    version(): string {
        return ["notes.json", "reports.json"]
            .map((name) => modifiedAt(path.join(this.directory, name)))
            .join("-");
    }

    viewed(): ViewedState {
        const text = readIfExists(path.join(this.directory, "viewed.json"));
        return text == null
            ? { headSha: null, marks: {}, pending: {} }
            : (JSON.parse(text) as ViewedState);
    }

    #readList<T>(name: string): T[] {
        const text = readIfExists(path.join(this.directory, name));
        const parsed: unknown = text == null ? [] : JSON.parse(text);
        return isArray(parsed) ? (parsed as T[]) : [];
    }

    #write(name: string, text: string): void {
        const file = path.join(this.directory, name);
        const temporary = `${file}.${process.pid}`;
        writeFileSync(temporary, text, { mode: 0o600 });
        renameSync(temporary, file);
    }
}

function openStore(
    dataDir: string,
    parameter: GitHubRepo,
    parts: string[]
): ReviewStore {
    const { host, name, owner } = parameter;

    const directory = [host, owner, name, ...parts].join("__").toLowerCase();
    const store = new ReviewStore(
        path.join(reviewsDirectory(dataDir), directory)
    );
    mkdirSync(store.directory, { mode: 0o700, recursive: true });
    return store;
}

function reviewsDirectory(dataDir: string): string {
    return path.join(dataDir, "hunk-reviews");
}

function listDirectory(directory: string): string[] {
    try {
        return readdirSync(directory);
    } catch (error) {
        return missing(error, []);
    }
}

function modifiedAt(file: string): number {
    try {
        return statSync(file).mtimeMs;
    } catch (error) {
        return missing(error, 0);
    }
}

function readIfExists(file: string): null | string {
    try {
        return readFileSync(file, "utf8");
    } catch (error) {
        return missing(error, null);
    }
}

function missing<T>(error: unknown, fallback: T): T {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return fallback;
    }
    throw error;
}

export type {
    FileCluster,
    ReviewedBranch,
    ReviewedPullRequest,
    ReviewReport,
    UnplacedComment,
    ViewedMark,
    ViewedState,
};
export { ReviewStore };
