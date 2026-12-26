// Adapted from hunk-reviewed's queue.ts and review-hash.ts
// (https://github.com/mikeclarke/hunk-reviewed), under the MIT License:
//
// Copyright (c) 2026 Mike Clarke
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software
// and associated documentation files (the "Software"), to deal in the Software without
// restriction, including without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
// Software is furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or
// substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
// BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
// NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

import { groupBy, isEmpty, last, partition, sortBy } from "lodash-es";
import { createHash } from "node:crypto";
import type { FileViewedState } from "../../shared/git/github.js";
import type { ViewedMark, ViewedState } from "./review-store.js";
import { Patch } from "./patch.js";

type ViewedFilesOptions = {
    files: readonly DiffFile[];
    headSha: string;
    state: ViewedState;
};

type DiffHunk = {
    index: number;
    newRange?: readonly [number, number];
    oldRange?: readonly [number, number];
};

type DiffFile = {
    changeType?: string;
    hunks?: readonly DiffHunk[];
    id: string;
    patch: string;
    path: string;
    previousPath?: string;
    stats: { additions: number; deletions: number };
};

type ViewedFile = {
    checked: boolean[];
    file: DiffFile;
    hash: string;
    hunkHashes: string[];
    isChanged: boolean;
    isNew: boolean;
    isViewed: boolean;
};

type ViewedPush = {
    isViewed: boolean;
    path: string;
};

type ViewedStep = {
    before: undefined | ViewedMark;
    hunk: null | number;
    id: string;
};

type DimmedLine = {
    line: number;
    range: [number, number];
    side: "new" | "old";
    tone: "dim";
};

// Hunk drops every highlight in a file that has more than this.
const MAX_DIMMED_LINES = 2000;

// Which files of a pull request you've viewed, and which changed since you did.
class ViewedFiles {
    readonly #files = new Map<string, ViewedFile>();
    readonly #headSha: string;
    readonly #history: ViewedStep[] = [];
    readonly #marks: Map<string, ViewedMark>;
    readonly #pending: Map<string, boolean>;
    #order: null | readonly string[] = null;

    constructor(options: ViewedFilesOptions) {
        const { files, headSha, state } = options;
        this.#headSha = headSha;
        this.#marks = new Map(Object.entries(state.marks));
        this.#pending = new Map(Object.entries(state.pending));
        for (const file of files) {
            this.#files.set(file.id, this.#describe(file));
        }
        // A mark that never reached GitHub mustn't be sent for contents you haven't seen.
        for (const { file, isViewed } of this.#files.values()) {
            if (this.#pending.get(file.path) === true && !isViewed) {
                this.#pending.delete(file.path);
            }
        }
    }

    static directory(path: string): string {
        return path.slice(0, Math.max(0, path.lastIndexOf("/")));
    }

    get canUndo(): boolean {
        return !isEmpty(this.#history);
    }

    get count(): number {
        return this.#files.size;
    }

    get hasMarks(): boolean {
        return !isEmpty(this.#marks);
    }

    // In the order the pane lists them, so moving between files follows what's on screen.
    get ordered(): ViewedFile[] {
        return this.sections().flatMap(({ files }) => files);
    }

    get paths(): string[] {
        return [...this.#files.values()].map(({ file }) => file.path);
    }

    get viewedCount(): number {
        return [...this.#files.values()].filter(({ isViewed }) => isViewed)
            .length;
    }

    confirm(pushes: ViewedPush[]): void {
        for (const { isViewed, path } of pushes) {
            if (this.#pending.get(path) === isViewed) {
                this.#pending.delete(path);
            }
        }
    }

    dimmedLines(id: string): DimmedLine[] {
        const viewed = this.get(id);
        if (
            viewed == null ||
            !(viewed.isViewed || viewed.checked.includes(true))
        ) {
            return [];
        }
        const dimmed = Patch.lines(viewed.file.patch).flatMap(
            (line): DimmedLine[] => {
                const isDimmed =
                    (viewed.isViewed || viewed.checked[line.hunk] === true) &&
                    !isEmpty(line.text);
                const side = line.kind === "removed" ? "old" : "new";
                return isDimmed
                    ? [
                          {
                              line: line[side]!,
                              range: [0, line.text.length],
                              side,
                              tone: "dim",
                          },
                      ]
                    : [];
            }
        );
        return dimmed.length > MAX_DIMMED_LINES ? [] : dimmed;
    }

    // Lists only the files at paths, in that order, until it's given null. Counts and marks still
    // cover every file.
    focus(paths: null | readonly string[]): void {
        this.#order = paths;
    }

    get(id: null | string): undefined | ViewedFile {
        return id == null ? undefined : this.#files.get(id);
    }

    has(file: Pick<DiffFile, "id" | "patch" | "path">): boolean {
        const known = this.#files.get(file.id)?.file;
        return known?.path === file.path && known.patch === file.patch;
    }

    isViewed(path: string): boolean {
        return [...this.#files.values()].some(
            ({ file, isViewed }) => file.path === path && isViewed
        );
    }

    // The nearest file you haven't viewed before or after id, wrapping around.
    next(
        id: null | string,
        visibleIds: ReadonlySet<string>,
        direction: "backward" | "forward" = "forward"
    ): undefined | ViewedFile {
        const files = this.ordered.filter(({ file }) =>
            visibleIds.has(file.id)
        );
        if (direction === "backward") {
            files.reverse();
        }
        const start = files.findIndex(({ file }) => file.id === id);
        return [...files.slice(start + 1), ...files.slice(0, start + 1)].find(
            ({ file, isViewed }) => !isViewed && file.id !== id
        );
    }

    // Takes in what GitHub has, and returns the marks GitHub is missing. A mark GitHub hasn't
    // confirmed yet wins over what GitHub says. Otherwise GitHub does, since it was changed there.
    reconcile(states: Map<string, FileViewedState>): ViewedPush[] {
        const pushes: ViewedPush[] = [];
        for (const viewed of this.#files.values()) {
            const { path } = viewed.file;
            const state = states.get(path);
            if (state == null) {
                this.#pending.delete(path);
                continue;
            }
            const isViewedOnGitHub = state === "VIEWED";
            // GitHub forgets a mark when a rebase touches the file, even if its diff reads the same.
            if (state === "DISMISSED" && viewed.isViewed) {
                this.#pending.set(path, true);
            }
            const wanted = this.#pending.get(path);
            if (wanted === isViewedOnGitHub) {
                this.#pending.delete(path);
            } else if (wanted != null) {
                pushes.push({ isViewed: wanted, path });
            } else if (isViewedOnGitHub && !viewed.isViewed) {
                this.#mark(viewed, markOf(viewed));
            } else if (state === "UNVIEWED" && viewed.isViewed) {
                this.#mark(viewed, undefined);
            } else if (state === "DISMISSED" && !this.#marks.has(path)) {
                this.#mark(viewed, { hash: "", hunks: [], isChanged: true });
            }
        }
        return pushes;
    }

    sections(): Array<{ files: ViewedFile[]; title: null | string }> {
        const order = this.#order;
        if (order != null) {
            const files = [...this.#files.values()].filter(({ file }) =>
                order.includes(file.path)
            );
            return [
                {
                    files: sortBy(files, ({ file }) =>
                        order.indexOf(file.path)
                    ),
                    title: null,
                },
            ];
        }
        const [changed, unchanged] = partition(
            [...this.#files.values()],
            "isChanged"
        );
        const [added, other] = partition(unchanged, "isNew");
        return [
            { files: changed, title: "Changed since you viewed" },
            { files: other, title: "Files" },
            { files: added, title: "New files" },
        ].map(({ files, title }) => ({
            files: Object.values(
                groupBy(
                    files,
                    ({ file }) => `/${ViewedFiles.directory(file.path)}`
                )
            ).flat(),
            title,
        }));
    }

    state(): ViewedState {
        return {
            headSha: this.#headSha,
            marks: Object.fromEntries(this.#marks),
            pending: Object.fromEntries(this.#pending),
        };
    }

    // Marks or unmarks a file, or one of its hunks. Marking the last hunk marks the file.
    toggle(id: string, hunk: null | number = null): void {
        const viewed = this.#files.get(id);
        if (viewed == null) {
            return;
        }
        this.#history.push({
            before: this.#marks.get(viewed.file.path),
            hunk,
            id,
        });
        if (hunk == null || isEmpty(viewed.hunkHashes)) {
            this.#change(viewed, viewed.isViewed ? undefined : markOf(viewed));
            return;
        }
        const hunks = viewed.hunkHashes.filter(
            (_, index) => viewed.checked[index] !== (index === hunk)
        );
        if (hunks.length === viewed.hunkHashes.length) {
            this.#change(viewed, markOf(viewed));
        } else {
            this.#change(
                viewed,
                isEmpty(hunks) && !viewed.isChanged
                    ? undefined
                    : {
                          hash: viewed.hash,
                          hunks,
                          isChanged: viewed.isChanged,
                          isPartial: true,
                      }
            );
        }
    }

    undo(): null | ViewedStep {
        const step = last(this.#history);
        if (step == null) {
            return null;
        }
        this.#history.pop();
        this.#change(this.#files.get(step.id)!, step.before);
        return step;
    }

    #change(viewed: ViewedFile, mark: undefined | ViewedMark): void {
        this.#mark(viewed, mark);
        const { file, isViewed } = this.#files.get(viewed.file.id)!;
        if (isViewed !== viewed.isViewed) {
            this.#pending.set(file.path, isViewed);
        }
    }

    #describe(file: DiffFile): ViewedFile {
        const mark = this.#marks.get(file.path);
        const hash = this.#hash(file);
        const hunkHashes = hashHunks(file);
        const isSame = mark?.hash === hash;
        const isViewed = isSame && mark.isPartial !== true;
        const checked = hunkHashes.map(
            (hunkHash) => isViewed || mark?.hunks.includes(hunkHash) === true
        );
        return {
            // Every hunk left can be one you've seen when others were removed or moved, and that's
            // still a change to look at.
            checked:
                !isViewed && checked.every(Boolean)
                    ? checked.map(() => false)
                    : checked,
            file,
            hash,
            hunkHashes,
            isChanged: mark != null && (!isSame || mark.isChanged === true),
            isNew: file.changeType === "new",
            isViewed,
        };
    }

    #hash(file: DiffFile): string {
        // Hunk shows nothing of a binary or huge file, so only the commit says whether it changed.
        return isEmpty(Patch.lines(file.patch))
            ? digest(`${this.#headSha}\n${file.patch}`)
            : hashPatch(file.patch);
    }

    #mark(viewed: ViewedFile, mark: undefined | ViewedMark): void {
        const { file } = viewed;
        if (mark == null) {
            this.#marks.delete(file.path);
        } else {
            this.#marks.set(file.path, mark);
        }
        this.#files.set(file.id, this.#describe(file));
    }
}

function markOf(viewed: ViewedFile): ViewedMark {
    return { hash: viewed.hash, hunks: viewed.hunkHashes };
}

// Two hunks can read the same, so each hash says which of them it is.
function hashHunks(file: DiffFile): string[] {
    const chunks = file.patch.split(/^@@[^\n]*\n/m).slice(1);
    if (chunks.length !== file.hunks?.length) {
        return [];
    }
    const seen = new Map<string, number>();
    return chunks.map((chunk) => {
        const hash = digest(chunk.replace(/\n$/, ""));
        const occurrence = seen.get(hash) ?? 0;
        seen.set(hash, occurrence + 1);
        return `${hash}.${occurrence}`;
    });
}

// Leaves out line numbers and blob IDs, so a rebase that only moves a change keeps its mark. The
// lines around each change count, and so does whitespace.
function hashPatch(patch: string): string {
    return digest(
        patch
            .split("\n")
            .filter((line) => !line.startsWith("index "))
            .map((line) => (line.startsWith("@@") ? "@@" : line))
            .join("\n")
    );
}

function digest(text: string): string {
    return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

export type { DiffFile, DiffHunk, ViewedFile, ViewedPush };
export { ViewedFiles };
