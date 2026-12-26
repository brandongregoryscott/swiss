// The files pane, laid out like hunk-reviewed's (https://github.com/mikeclarke/hunk-reviewed).
import type { ScrollBoxRenderable } from "@opentui/core";
import type { ExtensionPaneProps } from "hunkdiff/extension";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ClusterFocus } from "../dist/topics/hunk/clusters.js";
import type { DiffHunk, ViewedFile } from "../dist/topics/hunk/viewed-files.js";
import { ViewedFiles } from "../dist/topics/hunk/viewed-files.js";

type ViewedModel = {
    // The cluster being read, when it isn't every file.
    cluster: ClusterFocus | null;
    isShowingViewed: boolean;
    subscribe: (listener: () => void) => () => void;
    toggle: (props: ExtensionPaneProps, id: string, hunk?: number) => void;
    toggleHunks: (path: string) => void;
    expanded: ReadonlySet<string>;
    version: () => number;
    viewed: ViewedFiles;
};

type Line =
    | { file: ViewedFile; kind: "file" }
    | { file: ViewedFile; hunk: DiffHunk; kind: "hunk" }
    | { kind: "directory"; path: string }
    | { kind: "heading"; title: string };

type LineProps = {
    line: Line;
    model: ViewedModel;
    pane: ExtensionPaneProps;
};

const HINTS = [
    ["toggle-viewed", "file"],
    ["toggle-hunk-viewed", "hunk"],
    ["toggle-shown", "show all"],
] as const;

const CLUSTER_HINTS = [["next-cluster", "next cluster"]] as const;

export function ViewedFilesPane({
    model,
    ...pane
}: ExtensionPaneProps & { model: ViewedModel }) {
    const version = useSyncExternalStore(model.subscribe, model.version);
    const { files, selectedFileId, selectedHunkIndex, theme, width } = pane;
    const { cluster, viewed } = model;
    const scroll = useRef<ScrollBoxRenderable | null>(null);
    const lines = useMemo(
        () => linesOf(model, new Set(files.map(({ id }) => id))),
        [files, model, version]
    );
    const count = cluster?.cluster.files.length ?? viewed.count;
    const viewedCount =
        cluster?.cluster.files.filter((path) => viewed.isViewed(path)).length ??
        viewed.viewedCount;
    const isDone = count > 0 && viewedCount === count;

    useEffect(() => {
        if (selectedFileId == null) {
            return;
        }
        const isExpanded = lines.some(
            (line) =>
                line.kind === "hunk" &&
                line.file.file.id === selectedFileId &&
                line.hunk.index === selectedHunkIndex
        );
        scroll.current?.scrollChildIntoView(
            isExpanded
                ? hunkRowId(selectedFileId, selectedHunkIndex!)
                : fileRowId(selectedFileId)
        );
    }, [lines, selectedFileId, selectedHunkIndex]);

    return (
        <box
            backgroundColor={theme.panel}
            flexDirection="column"
            height="100%"
            width="100%">
            {cluster != null && <ClusterHeader focus={cluster} pane={pane} />}
            <box flexDirection="row" height={1} flexShrink={0}>
                <text
                    content={
                        model.isShowingViewed ? " All files" : " Files to view"
                    }
                    fg={theme.text}
                />
                <box flexGrow={1} />
                <text
                    content={`${viewedCount}/${count} `}
                    fg={isDone ? theme.badgeAdded : theme.accent}
                />
            </box>
            <scrollbox
                ref={scroll}
                flexGrow={1}
                focused={false}
                scrollY={true}
                viewportCulling={true}
                width="100%">
                {lines.length === 0 && (
                    <text
                        content={
                            isDone
                                ? cluster == null
                                    ? " ✓ You've viewed every file"
                                    : " ✓ You've viewed this cluster"
                                : " No files left here to view"
                        }
                        fg={isDone ? theme.badgeAdded : theme.muted}
                    />
                )}
                {lines.map((line) => (
                    <LineRow
                        key={keyOf(line)}
                        line={line}
                        model={model}
                        pane={pane}
                    />
                ))}
            </scrollbox>
            <text
                content={fit(` ${hints(pane, model)}`, width)}
                fg={theme.muted}
                flexShrink={0}
                height={1}
            />
        </box>
    );
}

function ClusterHeader({
    focus,
    pane,
}: {
    focus: ClusterFocus;
    pane: ExtensionPaneProps;
}) {
    const { cluster, index, total } = focus;
    const { theme } = pane;
    return (
        <box
            flexDirection="column"
            flexShrink={0}
            paddingBottom={1}
            paddingLeft={1}
            paddingRight={1}
            width="100%">
            <text
                content={`Cluster ${index + 1} of ${total} · ${cluster.label}`}
                style={{ fg: theme.accent, wrapMode: "word" }}
            />
            <text
                content={cluster.reason}
                style={{ fg: theme.muted, wrapMode: "word" }}
            />
        </box>
    );
}

function LineRow({ line, model, pane }: LineProps) {
    const { theme, width } = pane;
    switch (line.kind) {
        case "directory":
            return (
                <text
                    content={fit(` ${line.path}/`, width - 1)}
                    fg={theme.muted}
                    height={1}
                />
            );
        case "file":
            return <FileRow file={line.file} model={model} pane={pane} />;
        case "heading":
            return (
                <text content={` ${line.title}`} fg={theme.accent} height={1} />
            );
        case "hunk":
            return (
                <HunkRow
                    file={line.file}
                    hunk={line.hunk}
                    model={model}
                    pane={pane}
                />
            );
    }
}

function FileRow({
    file: viewed,
    model,
    pane,
}: {
    file: ViewedFile;
    model: ViewedModel;
    pane: ExtensionPaneProps;
}) {
    const { actions, selectedFileId, theme, width } = pane;
    const { checked, file, isChanged, isNew, isViewed } = viewed;
    const isSelected = file.id === selectedFileId;
    const seen = checked.filter(Boolean).length;
    const kind = isChanged
        ? "Δ "
        : isNew
          ? "+ "
          : file.changeType === "deleted"
            ? "− "
            : file.previousPath == null
              ? ""
              : "→ ";
    const arrow = model.expanded.has(file.path) ? "▾" : "▸";
    const progress =
        checked.length > 1 ? ` ${arrow}${seen}/${checked.length}` : "";
    const name = file.path.slice(file.path.lastIndexOf("/") + 1);
    const nameWidth = width - 6 - kind.length - progress.length;
    const { additions, deletions } = file.stats;
    const stats = ` +${additions} -${deletions}`;
    const hasStats = Bun.stringWidth(name) + stats.length <= nameWidth;
    return (
        <box
            backgroundColor={isSelected ? theme.selectedHunk : theme.panel}
            flexDirection="row"
            flexShrink={0}
            height={1}
            id={fileRowId(file.id)}
            width="100%">
            <text content={isSelected ? "▌" : " "} fg={theme.accent} />
            <text
                content={isViewed ? "[✓] " : seen > 0 ? "[–] " : "[ ] "}
                fg={isViewed ? theme.badgeAdded : theme.muted}
                onMouseDown={() => model.toggle(pane, file.id)}
            />
            {kind !== "" && (
                <text
                    content={kind}
                    fg={isChanged ? theme.accent : theme.fileModified}
                />
            )}
            <text
                content={fit(name, nameWidth)}
                fg={
                    isViewed
                        ? theme.muted
                        : isSelected
                          ? theme.accent
                          : theme.text
                }
                onMouseDown={() => actions.selectFile(file.id)}
            />
            {progress !== "" && (
                <text
                    content={progress}
                    fg={theme.muted}
                    onMouseDown={() => model.toggleHunks(file.path)}
                />
            )}
            <box flexGrow={1} />
            {hasStats && <text content={stats} fg={theme.muted} />}
        </box>
    );
}

function HunkRow({
    file: viewed,
    hunk,
    model,
    pane,
}: {
    file: ViewedFile;
    hunk: DiffHunk;
    model: ViewedModel;
    pane: ExtensionPaneProps;
}) {
    const { actions, selectedFileId, selectedHunkIndex, theme } = pane;
    const { id } = viewed.file;
    const isChecked = viewed.checked[hunk.index];
    const isSelected =
        id === selectedFileId && hunk.index === selectedHunkIndex;
    const [start, end] = hunk.newRange ?? hunk.oldRange ?? [0, 0];
    return (
        <box
            backgroundColor={isSelected ? theme.selectedHunk : theme.panel}
            flexDirection="row"
            flexShrink={0}
            height={1}
            id={hunkRowId(id, hunk.index)}
            width="100%">
            <text content={isSelected ? "   ▌" : "    "} fg={theme.accent} />
            <text
                content={isChecked ? "[✓] " : "[ ] "}
                fg={isChecked ? theme.badgeAdded : theme.muted}
                onMouseDown={() => model.toggle(pane, id, hunk.index)}
            />
            <text
                content={start === end ? `L${start}` : `L${start}–${end}`}
                fg={isChecked ? theme.muted : theme.text}
                onMouseDown={() => actions.selectHunk(id, hunk.index)}
            />
        </box>
    );
}

function linesOf(model: ViewedModel, visibleIds: Set<string>): Line[] {
    const sections = model.viewed
        .sections()
        .map(({ files, title }) => ({
            files: files.filter(
                ({ file, isViewed }) =>
                    visibleIds.has(file.id) &&
                    (model.isShowingViewed || !isViewed)
            ),
            title,
        }))
        .filter(({ files }) => files.length > 0);
    return sections.flatMap(({ files, title }): Line[] => [
        ...(title == null || (sections.length === 1 && !files[0]!.isChanged)
            ? []
            : [{ kind: "heading" as const, title }]),
        ...files.flatMap((viewed, index): Line[] => {
            const directory = ViewedFiles.directory(viewed.file.path);
            const previous = files[index - 1];
            const isNewDirectory =
                previous == null ||
                ViewedFiles.directory(previous.file.path) !== directory;
            return [
                ...(isNewDirectory && directory !== ""
                    ? [{ kind: "directory" as const, path: directory }]
                    : []),
                { file: viewed, kind: "file" },
                ...(model.expanded.has(viewed.file.path) &&
                viewed.checked.length > 1
                    ? viewed.file.hunks!.map((hunk) => ({
                          file: viewed,
                          hunk,
                          kind: "hunk" as const,
                      }))
                    : []),
            ];
        }),
    ]);
}

function hints(pane: ExtensionPaneProps, model: ViewedModel): string {
    return [...(model.cluster == null ? [] : CLUSTER_HINTS), ...HINTS]
        .flatMap(([command, label]) => {
            const key = pane.keybindings.getKeys(`swiss-review.${command}`)[0];
            const text =
                command === "toggle-shown" && model.isShowingViewed
                    ? "hide viewed"
                    : label;
            return key == null ? [] : [`${key} ${text}`];
        })
        .join(" · ");
}

function keyOf(line: Line): string {
    switch (line.kind) {
        case "directory":
            return `directory:${line.path}`;
        case "file":
            return fileRowId(line.file.file.id);
        case "heading":
            return `heading:${line.title}`;
        case "hunk":
            return hunkRowId(line.file.file.id, line.hunk.index);
    }
}

function fileRowId(id: string): string {
    return `viewed-file:${id}`;
}

function hunkRowId(id: string, hunk: number): string {
    return `viewed-hunk:${id}:${hunk}`;
}

function fit(text: string, width: number): string {
    const safe = text.replace(
        /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,
        "?"
    );
    if (Bun.stringWidth(safe) <= width) {
        return safe;
    }
    let fitted = "";
    for (const character of safe) {
        if (Bun.stringWidth(fitted + character) > width - 1) {
            break;
        }
        fitted += character;
    }
    return `${fitted}…`;
}

export type { ViewedModel };
