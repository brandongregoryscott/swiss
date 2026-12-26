import { describe, expect, it } from "vitest";
import type { FileCluster, ReviewReport } from "./review-store.js";
import { Clusters } from "./clusters.js";

describe("Clusters.of", () => {
    it("puts every file in exactly one cluster, whatever the reviewer returned", () => {
        const clusters = Clusters.of(
            [
                report([]),
                report([
                    cluster("Core", ["./b.ts", "a.ts", "gone.ts"]),
                    cluster("Again", ["a.ts"]),
                    cluster("Tests", ["a.test.ts", "b.ts"]),
                ]),
            ],
            ["a.test.ts", "a.ts", "b.ts", "c.ts"]
        );

        expect([0, 1, 2, 3].map((index) => clusters.at(index))).toMatchObject([
            { cluster: { files: ["b.ts", "a.ts"], label: "Core" }, total: 3 },
            { cluster: { files: ["a.test.ts"], label: "Tests" }, index: 1 },
            { cluster: { files: ["c.ts"], label: "Everything else" } },
            null,
        ]);
    });

    it("is empty when no reviewer grouped the files", () => {
        expect(Clusters.of([report([])], ["a.ts"]).isEmpty).toBe(true);
    });
});

describe("Clusters.first", () => {
    const clusters = new Clusters([
        cluster("One", ["a.ts"]),
        cluster("Two", ["b.ts", "c.ts"]),
    ]);

    it("starts at the first cluster with a file left to view", () => {
        expect(clusters.first((path) => path !== "c.ts")).toMatchObject({
            index: 1,
        });
    });

    it("starts at the beginning once every file is viewed", () => {
        expect(clusters.first(() => true)).toMatchObject({ index: 0 });
    });
});

function cluster(label: string, files: string[]): FileCluster {
    return { files, label, reason: "Read together" };
}

function report(fileClusters: FileCluster[]): ReviewReport {
    return {
        error: null,
        fileClusters,
        headSha: "abc",
        reviewer: "any",
        status: "done",
        summary: null,
        unplaced: [],
    };
}
