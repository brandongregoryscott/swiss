import type {
    ExtensionCommandContext,
    ExtensionEventContext,
    HunkExtensionAPI,
} from "hunkdiff/extension";
import type { ClusterFocus } from "../dist/topics/hunk/clusters.js";
import type { ReviewStore } from "../dist/topics/hunk/review-store.js";
import type { FilesControls } from "./viewed-files.tsx";
import { Clusters } from "../dist/topics/hunk/clusters.js";

type Notify = ExtensionCommandContext["notify"];

export type ClusterControls = {
    // Shows the cluster a file is in, with that file selected.
    open: (path: string, notify: Notify) => void;
};

// Reads the diff one cluster at a time. Hunk can't hide files itself, so the diff is loaded again
// with only the cluster's.
export function registerClusters(
    hunk: HunkExtensionAPI,
    store: ReviewStore,
    files: FilesControls
): ClusterControls {
    let clusters = new Clusters([]);
    let context: ExtensionEventContext | undefined;
    let isReloading = false;
    // The one asked for, the one in the diff being loaded, and the one on screen.
    let wanted: ClusterFocus | null = null;
    let loading: ClusterFocus | null = null;
    let shown: ClusterFocus | null = null;
    let selectedPath: null | string = null;

    async function show(
        focus: ClusterFocus | null,
        path: null | string,
        notify: Notify
    ) {
        // Until then swiss is reading the diff, and would take a hidden file for one that's gone.
        if (!store.isReady() || context == null) {
            notify("Hunk isn't ready yet. Try again", "warning");
            return;
        }
        wanted = focus;
        selectedPath = path;
        if (isReloading) {
            return;
        }
        isReloading = true;
        try {
            // Loading replaces context, and another cluster can be asked for in the meantime.
            while (wanted !== shown) {
                const result = await context.review.requestReload();
                if (!result.ok) {
                    wanted = shown;
                    context.notify(
                        `Hunk couldn't change which files are showing: ${result.detail}`,
                        "warning"
                    );
                }
            }
        } finally {
            isReloading = false;
        }
    }

    function start(notify: Notify) {
        clusters = Clusters.of(store.reports(), files.paths());
        if (clusters.isEmpty) {
            notify(
                store.reports().some(({ status }) => status === "running")
                    ? "No reviewer has grouped the files yet. One is still running"
                    : "No reviewer has grouped the files. Press A to ask one that does"
            );
            return;
        }
        void show(clusters.first(files.isViewed), null, notify);
    }

    function step({ notify }: ExtensionCommandContext, by: -1 | 1) {
        if (wanted == null) {
            start(notify);
            return;
        }
        const next = clusters.at(wanted.index + by);
        if (next == null) {
            notify(
                by === 1
                    ? "That's the last cluster. Press o to show every file"
                    : "That's the first cluster"
            );
            return;
        }
        void show(next, null, notify);
    }

    hunk.transformChangeset((changeset) => {
        loading = wanted;
        if (loading == null) {
            return changeset;
        }
        const paths = loading.cluster.files;
        return {
            ...changeset,
            files: changeset.files
                .filter(({ path }) => paths.includes(path))
                .sort((a, b) => paths.indexOf(a.path) - paths.indexOf(b.path)),
        };
    });

    hunk.on("changeset_loaded", (_, eventContext) => {
        context = eventContext;
        if (shown === loading) {
            return;
        }
        shown = loading;
        files.focus(shown);
        files.select(eventContext.navigation, selectedPath);
    });

    hunk.registerCommand(
        { id: "next-cluster", key: ")", title: "Next cluster" },
        (command) => step(command, 1)
    );
    hunk.registerCommand(
        { id: "previous-cluster", key: "(", title: "Previous cluster" },
        (command) => step(command, -1)
    );
    hunk.registerCommand(
        {
            id: "toggle-clusters",
            key: "o",
            title: "Review by cluster, or show every file",
        },
        ({ notify, selection }) => {
            if (wanted == null) {
                start(notify);
            } else {
                void show(null, selection.file?.path ?? null, notify);
            }
        }
    );

    return {
        open: (path, notify) => {
            if (wanted == null) {
                clusters = Clusters.of(store.reports(), files.paths());
            }
            const focus = clusters.of(path);
            if (focus != null) {
                void show(focus, path, notify);
            }
        },
    };
}
