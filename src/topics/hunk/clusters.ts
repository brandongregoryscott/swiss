import { isEmpty } from "lodash-es";
import type { FileCluster, ReviewReport } from "./review-store.js";

type ClusterFocus = {
    cluster: FileCluster;
    index: number;
    total: number;
};

const REST: Omit<FileCluster, "files"> = {
    label: "Everything else",
    reason: "Files the reviewer didn't put in a cluster.",
};

// The clusters of the first reviewer that grouped the files, to read one at a time.
class Clusters {
    readonly #clusters: FileCluster[];

    constructor(clusters: FileCluster[]) {
        this.#clusters = clusters;
    }

    // Every path ends up in exactly one cluster, whatever the reviewer returned. Empty when no
    // reviewer has grouped the files.
    static of(reports: ReviewReport[], paths: readonly string[]): Clusters {
        const report = reports.find(
            ({ fileClusters }) => !isEmpty(fileClusters)
        );
        const left = new Set(paths);
        const clusters = (report?.fileClusters ?? [])
            .map((cluster) => ({
                ...cluster,
                files: cluster.files
                    .map((file) => file.replace(/^\.\//, ""))
                    .filter((file) => left.delete(file)),
            }))
            .filter(({ files }) => !isEmpty(files));
        return new Clusters(
            isEmpty(clusters) || left.size === 0
                ? clusters
                : [...clusters, { ...REST, files: [...left] }]
        );
    }

    get isEmpty(): boolean {
        return isEmpty(this.#clusters);
    }

    at(index: number): ClusterFocus | null {
        const cluster = this.#clusters[index];
        return cluster == null
            ? null
            : { cluster, index, total: this.#clusters.length };
    }

    // The first one with a file left to view, or the first when they've all been viewed.
    first(isViewed: (path: string) => boolean): ClusterFocus | null {
        const index = this.#clusters.findIndex(
            ({ files }) => !files.every(isViewed)
        );
        return this.at(Math.max(0, index));
    }

    of(path: string): ClusterFocus | null {
        return this.at(
            this.#clusters.findIndex(({ files }) => files.includes(path))
        );
    }
}

export type { ClusterFocus };
export { Clusters };
