import type {
    ExtensionCommandContext,
    ExtensionLineHighlightControls,
    ExtensionPaneProps,
    ExtensionReviewNavigation,
    ExtensionStatusLineControls,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import type { ClusterFocus } from "../dist/topics/hunk/clusters.js";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import type { ViewedFile } from "../dist/topics/hunk/viewed-files.js";
import type { ViewedModel } from "./viewed-files-pane.tsx";
import { ViewedFiles } from "../dist/topics/hunk/viewed-files.js";
import { ViewedSync } from "../dist/topics/hunk/viewed-sync.js";
import { ViewedFilesPane } from "./viewed-files-pane.tsx";

type Target = {
    navigation: Pick<ExtensionReviewNavigation, "selectFile" | "selectHunk">;
    notify: ExtensionCommandContext["notify"];
    selectedFileId: null | string;
    visibleIds: Set<string>;
};

// What reviewing by cluster needs from the files pane.
export type FilesControls = {
    focus: (cluster: ClusterFocus | null) => void;
    isViewed: (path: string) => boolean;
    // Every file in the review, whether or not it's showing.
    paths: () => string[];
    // Selects a file, or the first one listed that you haven't viewed.
    select: (navigation: Target["navigation"], path: null | string) => void;
};

const HIGHLIGHTER = "viewed";

export function registerViewedFiles(
    hunk: HunkExtensionAPI,
    store: ReviewStore
): FilesControls | null {
    const reviewed = store.reviewed();
    if (reviewed == null) {
        return null;
    }
    const listeners = new Set<() => void>();
    let hasLoaded = false;
    let highlights: ExtensionLineHighlightControls | undefined;
    let needsRepaint = false;
    let notify: ExtensionCommandContext["notify"] = () => {};
    let statusLine: ExtensionStatusLineControls | undefined;
    let version = 0;
    let viewed = viewedFiles([]);

    const pullRequest = store.pullRequest();
    const sync =
        pullRequest == null
            ? null
            : new ViewedSync({
                  onChange: () => {
                      repaint();
                      publish();
                  },
                  onProblem: (message) => notify(message, "warning"),
                  pullRequest,
                  store,
              });

    const model: ViewedModel = {
        cluster: null,
        expanded: new Set(),
        isShowingViewed: false,
        subscribe: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        toggle: (props, id, index) =>
            toggle(
                {
                    navigation: props.actions,
                    notify: props.actions.notify,
                    selectedFileId: props.selectedFileId,
                    visibleIds: new Set(props.files.map((file) => file.id)),
                },
                id,
                index ?? null
            ),
        toggleHunks: (path) => {
            const expanded = new Set(model.expanded);
            if (!expanded.delete(path)) {
                expanded.add(path);
            }
            model.expanded = expanded;
            publish();
        },
        version: () => version,
        get viewed() {
            return viewed;
        },
    };

    function viewedFiles(
        files: ConstructorParameters<typeof ViewedFiles>[0]["files"]
    ): ViewedFiles {
        return new ViewedFiles({
            files,
            headSha: reviewed!.headSha,
            state: store.viewed(),
        });
    }

    function publish() {
        const { count, viewedCount } = viewed;
        statusLine?.set({
            alignment: "right",
            id: "viewed",
            priority: 10,
            spans: [
                {
                    text: `${viewedCount}/${count} viewed`,
                    tone: viewedCount === count ? "added" : "accent",
                },
            ],
        });
        const { cluster } = model;
        if (cluster == null) {
            statusLine?.clear("cluster");
        } else {
            statusLine?.set({
                alignment: "right",
                id: "cluster",
                priority: 11,
                spans: [
                    {
                        text: `Cluster ${cluster.index + 1}/${cluster.total}`,
                        tone: "accent",
                    },
                ],
            });
        }
        version++;
        for (const listener of listeners) {
            listener();
        }
    }

    // Hunk only hands out highlight controls with a command, so until one runs, changes wait.
    function repaint() {
        if (highlights == null) {
            needsRepaint = true;
        } else {
            highlights.refresh(HIGHLIGHTER);
        }
    }

    function targetOf(context: ExtensionCommandContext): Target {
        highlights = context.highlights;
        if (needsRepaint) {
            needsRepaint = false;
            repaint();
        }
        return {
            navigation: context.navigation,
            notify: context.notify,
            selectedFileId: context.selection.file?.id ?? null,
            visibleIds: new Set(context.selection.files.map(({ id }) => id)),
        };
    }

    async function save() {
        store.saveViewed(viewed.state());
        repaint();
        publish();
        await sync?.request(viewed);
    }

    async function toggle(target: Target, id: string, index: null | number) {
        // Marking a file moves it out of its section, so find what follows it first.
        const next = viewed.next(id, target.visibleIds);
        const wasViewed = viewed.get(id)?.isViewed === true;
        viewed.toggle(id, index);
        const current = viewed.get(id);
        if (current != null && target.selectedFileId === id) {
            if (current.isViewed && next != null) {
                select(target, next);
            } else if (index != null && current.checked[index] === true) {
                select(target, current, index);
            }
        }
        if (current?.isViewed === true && !wasViewed) {
            sayIfClusterDone(target);
        }
        await save();
    }

    function sayIfClusterDone({ notify }: Target) {
        const { cluster } = model;
        if (cluster?.cluster.files.every((path) => viewed.isViewed(path))) {
            notify(
                cluster.index + 1 === cluster.total
                    ? "You've viewed the last cluster. Press o to show every file"
                    : "You've viewed this cluster. Press ) for the next one"
            );
        }
    }

    async function toggleSelected(
        context: ExtensionCommandContext,
        isHunk: boolean
    ) {
        const target = targetOf(context);
        const { file, hunkIndex } = context.selection;
        if (file == null) {
            target.notify("Select a file first", "warning");
            return;
        }
        await toggle(target, file.id, isHunk ? hunkIndex : null);
    }

    function move(
        context: ExtensionCommandContext,
        direction: "backward" | "forward"
    ) {
        const target = targetOf(context);
        const next = viewed.next(
            target.selectedFileId,
            target.visibleIds,
            direction
        );
        if (next == null) {
            target.notify("No other files left to view");
        } else {
            select(target, next);
        }
    }

    hunk.registerPane({
        component: (props) => <ViewedFilesPane {...props} model={model} />,
        id: "files",
        placement: "left",
        replaces: "hunk:files",
        title: "Files",
        width: { fraction: 0.27, max: 64, min: 23, preferred: 34 },
    });

    hunk.registerLineHighlighter({
        highlight: ({ file }) => viewed.dimmedLines(file.id),
        id: HIGHLIGHTER,
    });

    hunk.on("changeset_loaded", async ({ changeset }, context) => {
        notify = context.notify;
        statusLine = context.statusLine;
        highlights = undefined;
        // Moving between clusters loads some of the same files again.
        if (
            viewed.count > 0 &&
            changeset.files.every((file) => viewed.has(file))
        ) {
            publish();
            return;
        }
        viewed = viewedFiles(changeset.files);
        viewed.focus(model.cluster?.cluster.files ?? null);
        publish();
        const first = viewed.ordered.find(({ isViewed }) => !isViewed);
        if (!hasLoaded && viewed.hasMarks && first != null) {
            select({ navigation: context.navigation }, first);
        }
        hasLoaded = true;
        await sync?.request(viewed);
    });

    // Picks up what you've viewed on GitHub since, except when only the cluster changed.
    hunk.on("session_reload", async ({ reason }) => {
        if (reason !== "extension") {
            await sync?.request(viewed);
        }
    });

    hunk.registerCommand(
        { id: "toggle-viewed", key: "x", title: "Mark file as viewed" },
        (context) => toggleSelected(context, false)
    );
    hunk.registerCommand(
        { id: "toggle-hunk-viewed", key: "h", title: "Mark hunk as viewed" },
        (context) => toggleSelected(context, true)
    );
    hunk.registerCommand(
        { id: "toggle-shown", key: "X", title: "Show or hide viewed files" },
        (context) => {
            targetOf(context);
            model.isShowingViewed = !model.isShowingViewed;
            publish();
        }
    );
    hunk.registerCommand(
        { id: "next-unviewed", key: ">", title: "Next file to view" },
        (context) => move(context, "forward")
    );
    hunk.registerCommand(
        { id: "previous-unviewed", key: "<", title: "Previous file to view" },
        (context) => move(context, "backward")
    );
    hunk.registerCommand(
        { id: "undo-viewed", key: "U", title: "Undo last viewed mark" },
        async (context) => {
            const target = targetOf(context);
            const step = viewed.undo();
            if (step == null) {
                target.notify("No viewed marks to undo");
                return;
            }
            if (target.visibleIds.has(step.id)) {
                target.navigation.selectFile(step.id);
            }
            await save();
        }
    );

    return {
        focus: (cluster) => {
            model.cluster = cluster;
            viewed.focus(cluster?.cluster.files ?? null);
            publish();
        },
        isViewed: (path) => viewed.isViewed(path),
        paths: () => viewed.paths,
        select: (navigation, path) => {
            const { ordered } = viewed;
            const next =
                ordered.find(({ file }) => file.path === path) ??
                ordered.find(({ isViewed }) => !isViewed) ??
                ordered[0];
            if (next != null) {
                select({ navigation }, next);
            }
        },
    };
}

function select(
    target: Pick<Target, "navigation">,
    viewed: ViewedFile,
    after = -1
) {
    const { checked, file } = viewed;
    const following = checked.indexOf(false, after + 1);
    const hunk = following === -1 ? checked.indexOf(false) : following;
    if (hunk === -1) {
        target.navigation.selectFile(file.id);
    } else {
        target.navigation.selectHunk(file.id, hunk);
    }
}
