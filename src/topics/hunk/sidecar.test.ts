import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Sidecar } from "./sidecar.js";

describe("Sidecar.slug", () => {
    it("builds the owner/name slug of a GitHub repo", () => {
        const result = Sidecar.slug({
            host: "github.com",
            name: "api",
            owner: "acme",
        });

        expect(result).toBe("acme/api");
    });
});

describe("Sidecar.write and Sidecar.readAllForReview", () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), "swiss-sidecar-"));
    });
    afterEach(() => rmSync(dir, { force: true, recursive: true }));

    it("writes and reads back one source's findings", () => {
        Sidecar.write("acme/api", 42, "vadim", { summary: "Looks fine" }, dir);

        const result = Sidecar.readAllForReview("acme/api", 42, dir);

        expect(result).toEqual([
            { findings: { summary: "Looks fine" }, source: "vadim" },
        ]);
    });

    it("reads every source registered for the same PR, sorted by source", () => {
        Sidecar.write("acme/api", 42, "vadim", { summary: "From vadim" }, dir);
        Sidecar.write(
            "acme/api",
            42,
            "bootstraps-context-review",
            { summary: "From bootstraps" },
            dir
        );

        const result = Sidecar.readAllForReview("acme/api", 42, dir);

        expect(result.map((section) => section.source)).toEqual([
            "bootstraps-context-review",
            "vadim",
        ]);
    });

    it("doesn't mix up findings from a different PR or repo", () => {
        Sidecar.write("acme/api", 42, "vadim", { summary: "PR 42" }, dir);
        Sidecar.write("acme/api", 43, "vadim", { summary: "PR 43" }, dir);
        Sidecar.write(
            "acme/web",
            42,
            "vadim",
            { summary: "Different repo" },
            dir
        );

        const result = Sidecar.readAllForReview("acme/api", 42, dir);

        expect(result).toEqual([
            { findings: { summary: "PR 42" }, source: "vadim" },
        ]);
    });

    it("returns nothing for a PR with no findings yet", () => {
        const result = Sidecar.readAllForReview("acme/api", 99, dir);

        expect(result).toEqual([]);
    });
});
