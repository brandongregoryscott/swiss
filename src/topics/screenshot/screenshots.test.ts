import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ScreenshotError, Screenshots } from "./screenshots.js";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const NOW = new Date(2026, 11, 18, 9, 5, 7);

describe("Screenshots", () => {
    let dir: string;

    beforeEach(async () => {
        dir = await mkdtemp(path.join(tmpdir(), "swiss-screenshot-test-"));
    });

    afterEach(async () => {
        await rm(dir, { force: true, recursive: true });
    });

    describe("resolveUrl", () => {
        it("adds http to local addresses without a scheme", async () => {
            const testCases = [
                ["localhost", "http://localhost/"],
                ["localhost:3000/settings", "http://localhost:3000/settings"],
                ["127.0.0.1:8080", "http://127.0.0.1:8080/"],
                ["0.0.0.0:5173/", "http://0.0.0.0:5173/"],
            ];

            for (const [input, expected] of testCases) {
                const result = await Screenshots.resolveUrl(input!);

                expect(result, input).toBe(expected);
            }
        });

        it("adds https to other addresses without a scheme", async () => {
            const result = await Screenshots.resolveUrl("example.com/pricing");

            expect(result).toBe("https://example.com/pricing");
        });

        it("keeps a URL's own scheme", async () => {
            const result = await Screenshots.resolveUrl(
                "http://example.com/a?b=c"
            );

            expect(result).toBe("http://example.com/a?b=c");
        });

        it("turns an existing file into a file URL", async () => {
            const file = path.join(dir, "page.html");
            await writeFile(file, "<p>page</p>");

            const result = await Screenshots.resolveUrl(file);

            expect(result).toBe(pathToFileURL(file).href);
        });

        it("rejects something that isn't a URL or a file", async () => {
            const result = Screenshots.resolveUrl("not a url");

            await expect(result).rejects.toThrow(ScreenshotError);
        });
    });

    describe("outputFile", () => {
        it("names the file after the time in the current directory by default", async () => {
            const result = await Screenshots.outputFile(undefined, NOW);

            expect(result).toBe(path.resolve("screenshot-20261218-090507.png"));
        });

        it("names the file after the time inside an existing directory", async () => {
            const result = await Screenshots.outputFile(dir, NOW);

            expect(result).toBe(
                path.join(dir, "screenshot-20261218-090507.png")
            );
        });

        it("adds .png to a path without an extension", async () => {
            const result = await Screenshots.outputFile(
                path.join(dir, "home"),
                NOW
            );

            expect(result).toBe(path.join(dir, "home.png"));
        });

        it("expands ~ to the home directory", async () => {
            const result = await Screenshots.outputFile("~/shots/home.png");

            expect(result).toBe(path.join(homedir(), "shots/home.png"));
        });

        it("rejects an extension other than .png", async () => {
            const result = Screenshots.outputFile(path.join(dir, "home.jpg"));

            await expect(result).rejects.toThrow(ScreenshotError);
        });
    });

    describe("findChrome", () => {
        it("uses the first candidate that exists", async () => {
            const chrome = path.join(dir, "chrome");
            await writeFile(chrome, "");

            const result = await Screenshots.findChrome(undefined, [
                path.join(dir, "missing"),
                chrome,
            ]);

            expect(result).toBe(chrome);
        });

        it("fails when no candidate exists", async () => {
            const result = Screenshots.findChrome(undefined, [
                path.join(dir, "missing"),
            ]);

            await expect(result).rejects.toThrow(ScreenshotError);
        });

        it("uses the chosen executable over the candidates", async () => {
            const chosen = path.join(dir, "chromium");
            await writeFile(chosen, "");

            const result = await Screenshots.findChrome(chosen, [
                path.join(dir, "missing"),
            ]);

            expect(result).toBe(chosen);
        });

        it("fails when the chosen executable doesn't exist", async () => {
            const result = Screenshots.findChrome(path.join(dir, "missing"), [
                CHROME,
            ]);

            await expect(result).rejects.toThrow(ScreenshotError);
        });
    });

    describe("pngSize", () => {
        it("reads the width and height from the PNG header", () => {
            const header = Buffer.from(
                "89504e470d0a1a0a0000000d49484452000003c000000870",
                "hex"
            );

            const result = Screenshots.pngSize(header);

            expect(result).toEqual({ height: 2160, width: 960 });
        });

        it("rejects data that isn't a PNG", () => {
            const result = () => Screenshots.pngSize(Buffer.alloc(24));

            expect(result).toThrow(ScreenshotError);
        });
    });

    describe.skipIf(!existsSync(CHROME))("capture", () => {
        it("saves a PNG at the viewport's size times the scale, and deletes its profile", async () => {
            const page = path.join(dir, "page.html");
            await writeFile(page, "<h1 id='title'>Hello</h1>");
            const file = path.join(dir, "shots", "page.png");
            const profilesBefore = await screenshotProfiles();

            const result = await Screenshots.capture({
                chrome: CHROME,
                delayMs: 0,
                file,
                fullPage: false,
                headed: false,
                height: 300,
                scale: 2,
                timeout: "30s",
                timeoutMs: 30_000,
                url: pathToFileURL(page).href,
                waitFor: "#title",
                width: 400,
            });

            expect(result).toEqual({
                file,
                height: 600,
                status: 200,
                width: 800,
            });
            expect(existsSync(file)).toBe(true);
            expect(await screenshotProfiles()).toEqual(profilesBefore);
        });

        it("fails when nothing matches the selector to wait for", async () => {
            const page = path.join(dir, "page.html");
            await writeFile(page, "<h1>Hello</h1>");

            const result = Screenshots.capture({
                chrome: CHROME,
                delayMs: 0,
                file: path.join(dir, "page.png"),
                fullPage: false,
                headed: false,
                height: 300,
                scale: 1,
                timeout: "1s",
                timeoutMs: 1000,
                url: pathToFileURL(page).href,
                waitFor: "#missing",
                width: 400,
            });

            await expect(result).rejects.toThrow(
                "Nothing on the page matched #missing and was visible within 1s"
            );
        });
    });
});

async function screenshotProfiles(): Promise<string[]> {
    const entries = await readdir(tmpdir());
    return entries.filter((entry) => entry.startsWith("swiss-screenshot-"));
}
