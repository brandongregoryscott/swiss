import { orderBy, sumBy, isEmpty } from "lodash-es";

type Side = "new" | "old";

type FilePatch = {
    patch: string;
    path: string;
};

type PatchLine = {
    hunk: number;
    kind: "added" | "context" | "removed";
    new: null | number;
    old: null | number;
    text: string;
};

type Position = {
    line: number;
    side: Side;
};

type RenderedFile = {
    path: string;
    text: string;
};

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

class Patch {
    static readonly MARKS = { added: "+", context: " ", removed: "-" };

    static firstChange(patch: string): null | Position {
        const change = Patch.lines(patch).find(
            ({ kind }) => kind !== "context"
        );
        if (change == null) {
            return null;
        }
        return change.kind === "removed"
            ? { line: change.old!, side: "old" }
            : { line: change.new!, side: "new" };
    }

    static has(patch: string, position: Position): boolean {
        return Patch.side(patch, position.side).some(
            (line) => line[position.side] === position.line
        );
    }

    static lines(patch: string): PatchLine[] {
        const lines: PatchLine[] = [];
        let hunk = -1;
        let oldLine = 0;
        let newLine = 0;
        let oldLeft = 0;
        let newLeft = 0;
        for (const raw of patch.split("\n")) {
            if (oldLeft <= 0 && newLeft <= 0) {
                const header = HUNK_HEADER.exec(raw);
                if (header != null) {
                    hunk++;
                    oldLine = Number(header[1]);
                    oldLeft = Number(header[2] ?? 1);
                    newLine = Number(header[3]);
                    newLeft = Number(header[4] ?? 1);
                }
                continue;
            }
            const text = raw.slice(1).replace(/\r$/, "");
            if (raw.startsWith("+")) {
                lines.push({
                    hunk,
                    kind: "added",
                    new: newLine++,
                    old: null,
                    text,
                });
                newLeft--;
            } else if (raw.startsWith("-")) {
                lines.push({
                    hunk,
                    kind: "removed",
                    new: null,
                    old: oldLine++,
                    text,
                });
                oldLeft--;
            } else if (!raw.startsWith("\\")) {
                lines.push({
                    hunk,
                    kind: "context",
                    new: newLine++,
                    old: oldLine++,
                    text,
                });
                oldLeft--;
                newLeft--;
            }
        }
        return lines;
    }

    static render(files: FilePatch[], budget: number): string {
        const rendered = files.map(
            ({ patch, path }): RenderedFile => ({ path, text: numbered(patch) })
        );
        const omitted = new Set<string>();
        let size = sumBy(rendered, ({ text }) => text.length);
        for (const file of orderBy(
            rendered,
            ({ text }) => text.length,
            "desc"
        )) {
            if (size <= budget) {
                break;
            }
            omitted.add(file.path);
            size -= file.text.length;
        }
        return rendered
            .map(({ path, text }) =>
                omitted.has(path)
                    ? `### ${path}\n\nLeft out because the diff is too large. Read the file in the checkout.`
                    : `### ${path}\n\n${text}`
            )
            .join("\n\n");
    }

    static side(patch: string, side: Side): PatchLine[] {
        return Patch.lines(patch).filter((line) => line[side] != null);
    }
}

function numbered(patch: string): string {
    const lines = Patch.lines(patch);
    if (isEmpty(lines)) {
        return "No line changes, like a rename or a binary file.";
    }
    let previous: null | PatchLine = null;
    const output: string[] = [];
    for (const line of lines) {
        if (previous != null && previous.hunk !== line.hunk) {
            output.push("...");
        }
        output.push(
            `${column(line.old)} ${column(line.new)} ${Patch.MARKS[line.kind]} ${line.text}`
        );
        previous = line;
    }
    return output.join("\n");
}

function column(line: null | number): string {
    return String(line ?? "").padStart(5);
}

export type { FilePatch, PatchLine, Position, Side };
export { Patch };
