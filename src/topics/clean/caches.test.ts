import { first } from "lodash-es";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CacheTool } from "./caches.js";
import { ToolCaches } from "./caches.js";

let root: string;
let cacheDir: string;

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "swiss-caches-"));
    cacheDir = path.join(root, "cache");
    mkdirSync(cacheDir);
    writeFileSync(path.join(cacheDir, "package"), Buffer.alloc(64_000));
});

afterEach(() => rmSync(root, { force: true, recursive: true }));

describe("ToolCaches", () => {
    it("measures a tool's cache where the tool says it is", async () => {
        const result = await ToolCaches.find([tool()]);

        expect(result).toHaveLength(1);
        expect(first(result)).toMatchObject({ name: "fake", path: cacheDir });
        expect(first(result)!.size).toBeGreaterThanOrEqual(64_000);
    });

    it("skips tools that aren't installed", async () => {
        const result = await ToolCaches.find([
            tool({ locate: ["swiss-no-such-tool"] }),
        ]);

        expect(result).toEqual([]);
    });

    it("skips a cache that isn't an absolute path", async () => {
        const result = await ToolCaches.find([
            tool({ locate: ["echo", "undefined"] }),
        ]);

        expect(result).toEqual([]);
    });

    it("cleans with the tool's own command and reports what it freed", async () => {
        const [cache] = await ToolCaches.find([tool()]);

        const result = await ToolCaches.clean(cache!);

        expect(result).toEqual({
            freed: cache!.size,
            name: "fake",
            status: "cleaned",
        });
        expect(existsSync(cacheDir)).toBe(false);
    });

    it("reports a command that fails", async () => {
        const [cache] = await ToolCaches.find([tool({ clean: ["false"] })]);

        const result = await ToolCaches.clean(cache!);

        expect(result).toMatchObject({ name: "fake", status: "error" });
        expect(existsSync(cacheDir)).toBe(true);
    });
});

function tool(overrides: Partial<CacheTool> = {}): CacheTool {
    return {
        clean: ["rm", "-r", cacheDir],
        locate: ["echo", cacheDir],
        name: "fake",
        ...overrides,
    };
}
