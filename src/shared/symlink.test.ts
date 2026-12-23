import {
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readlinkSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linkEntry } from "./symlink.js";

describe("linkEntry", () => {
    let dir: string;
    let source: string;
    let destination: string;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), "swiss-symlink-"));
        source = path.join(dir, "source");
        destination = path.join(dir, "destination");
        mkdirSync(source, { recursive: true });
    });
    afterEach(() => rmSync(dir, { force: true, recursive: true }));

    it("adds a symlink when nothing is there", async () => {
        const result = await linkEntry(source, destination, "dir");

        expect(result).toBe("added");
        expect(readlinkSync(destination)).toBe(source);
    });

    it("leaves an existing link unchanged on a second run", async () => {
        await linkEntry(source, destination, "dir");

        const result = await linkEntry(source, destination, "dir");

        expect(result).toBe("unchanged");
    });

    it("repoints a link that targets somewhere else", async () => {
        symlinkSync(path.join(dir, "elsewhere"), destination);

        const result = await linkEntry(source, destination, "dir");

        expect(result).toBe("updated");
        expect(readlinkSync(destination)).toBe(source);
    });

    it("skips a real directory with the same name", async () => {
        mkdirSync(destination, { recursive: true });

        const result = await linkEntry(source, destination, "dir");

        expect(result).toBe("skipped");
        expect(lstatSync(destination).isDirectory()).toBe(true);
    });

    it("links a file, not just a directory", async () => {
        const filePath = path.join(dir, "file-source.tsx");
        writeFileSync(filePath, "export default 1;\n", "utf8");
        const fileDestination = path.join(dir, "file-destination.tsx");

        const result = await linkEntry(filePath, fileDestination, "file");

        expect(result).toBe("added");
        expect(readlinkSync(fileDestination)).toBe(filePath);
    });
});
