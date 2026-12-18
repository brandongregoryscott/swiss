import type { Browser, HTTPResponse, Page } from "puppeteer-core";
import { format } from "date-fns";
import { isEmpty } from "lodash-es";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import puppeteer, { TimeoutError } from "puppeteer-core";
import { UserError } from "../../shared/errors.js";
import { Files } from "../../shared/files.js";
import { Text } from "../../shared/text.js";

type ScreenshotOptions = {
    chrome: string;
    delayMs: number;
    file: string;
    fullPage: boolean;
    headed: boolean;
    height: number;
    scale: number;
    timeout: string;
    timeoutMs: number;
    url: string;
    waitFor: null | string;
    width: number;
};

type PngSize = {
    height: number;
    width: number;
};

type SavedScreenshot = {
    file: string;
    height: number;
    status: null | number;
    width: number;
};

const CHROME_PATHS: Partial<Record<NodeJS.Platform, string[]>> = {
    darwin: [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        path.join(
            homedir(),
            "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        ),
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ],
    linux: [
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
    ],
};

const LOCAL_HOST =
    /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(:|\/|$)/i;

const SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;

const PNG_SIGNATURE = "89504e470d0a1a0a";

class Screenshots {
    static async capture(options: ScreenshotOptions): Promise<SavedScreenshot> {
        const profile = await mkdtemp(path.join(tmpdir(), "swiss-screenshot-"));
        try {
            const browser = await launch(options, profile);
            try {
                const page = await firstPage(browser);
                page.setDefaultTimeout(options.timeoutMs);
                const response = await load(page, options);
                if (options.waitFor != null) {
                    await waitFor(page, options.waitFor, options.timeout);
                }
                if (options.delayMs > 0) {
                    await setTimeout(options.delayMs);
                }
                const image = await page.screenshot({
                    fullPage: options.fullPage,
                    type: "png",
                });
                await mkdir(path.dirname(options.file), { recursive: true });
                await writeFile(options.file, image);
                return {
                    file: options.file,
                    ...Screenshots.pngSize(image),
                    status: response?.status() ?? null,
                };
            } finally {
                await browser.close();
            }
        } finally {
            await rm(profile, { force: true, recursive: true });
        }
    }

    static async findChrome(
        chosen: string | undefined,
        candidates = CHROME_PATHS[process.platform] ?? []
    ): Promise<string> {
        if (chosen != null) {
            const executable = path.resolve(Files.expandHome(chosen));
            if (!(await Files.exists(executable))) {
                throw new ScreenshotError(
                    `There's no Chrome at ${Text.displayPath(executable)}`
                );
            }
            return executable;
        }
        for (const candidate of candidates) {
            if (await Files.exists(candidate)) {
                return candidate;
            }
        }
        throw new ScreenshotError(
            "Couldn't find Chrome; install Google Chrome, or pass the path to a Chrome or Chromium executable with --chrome or SWISS_CHROME"
        );
    }

    static async outputFile(
        output: string | undefined,
        now = new Date()
    ): Promise<string> {
        const name = `screenshot-${format(now, "yyyyMMdd-HHmmss")}.png`;
        if (output == null) {
            return path.resolve(name);
        }
        const file = path.resolve(Files.expandHome(output));
        if (await Files.isDirectory(file)) {
            return path.join(file, name);
        }
        const extension = path.extname(file);
        if (isEmpty(extension)) {
            return `${file}.png`;
        }
        if (extension.toLowerCase() !== ".png") {
            throw new ScreenshotError(
                `Screenshots are saved as PNG, so ${output} has to end in .png`
            );
        }
        return file;
    }

    static pngSize(image: Uint8Array): PngSize {
        const bytes = Buffer.from(image);
        if (
            bytes.length < 24 ||
            bytes.subarray(0, 8).toString("hex") !== PNG_SIGNATURE
        ) {
            throw new ScreenshotError("Chrome didn't return a PNG");
        }
        return {
            height: bytes.readUInt32BE(20),
            width: bytes.readUInt32BE(16),
        };
    }

    static async resolveUrl(input: string): Promise<string> {
        const trimmed = input.trim();
        if (SCHEME.test(trimmed)) {
            return parsedUrl(trimmed, input);
        }
        const file = path.resolve(Files.expandHome(trimmed));
        if (await Files.exists(file)) {
            return pathToFileURL(file).href;
        }
        const scheme = LOCAL_HOST.test(trimmed) ? "http" : "https";
        return parsedUrl(`${scheme}://${trimmed}`, input);
    }
}

class ScreenshotError extends UserError {}

async function firstPage(browser: Browser): Promise<Page> {
    const [page] = await browser.pages();
    return page ?? (await browser.newPage());
}

async function launch(
    options: ScreenshotOptions,
    profile: string
): Promise<Browser> {
    try {
        return await puppeteer.launch({
            args: [`--window-size=${options.width},${options.height}`],
            defaultViewport: {
                deviceScaleFactor: options.scale,
                height: options.height,
                width: options.width,
            },
            executablePath: options.chrome,
            headless: !options.headed,
            userDataDir: profile,
        });
    } catch (error) {
        throw new ScreenshotError(
            `Couldn't start Chrome at ${Text.displayPath(options.chrome)}: ${(error as Error).message}`
        );
    }
}

async function load(
    page: Page,
    options: ScreenshotOptions
): Promise<HTTPResponse | null> {
    try {
        return await page.goto(options.url, { waitUntil: "networkidle2" });
    } catch (error) {
        if (error instanceof TimeoutError) {
            throw new ScreenshotError(
                `${options.url} was still loading after ${options.timeout}; pass a longer --timeout`
            );
        }
        const networkError = /net::ERR_[A-Z_]+/.exec((error as Error).message);
        if (networkError != null) {
            throw new ScreenshotError(
                `Couldn't load ${options.url}: ${networkError[0]}`
            );
        }
        throw error;
    }
}

function parsedUrl(url: string, input: string): string {
    if (!URL.canParse(url)) {
        throw new ScreenshotError(`${input} isn't a URL or a file`);
    }
    return new URL(url).href;
}

async function waitFor(
    page: Page,
    selector: string,
    timeout: string
): Promise<void> {
    try {
        await page.$(selector);
    } catch (error) {
        if ((error as Error).message.includes("is not a valid selector")) {
            throw new ScreenshotError(`${selector} isn't a CSS selector`);
        }
        throw error;
    }
    try {
        await page.waitForSelector(selector, { visible: true });
    } catch (error) {
        if (error instanceof TimeoutError) {
            throw new ScreenshotError(
                `Nothing on the page matched ${selector} and was visible within ${timeout}`
            );
        }
        throw error;
    }
}

export type { SavedScreenshot, ScreenshotOptions };
export { ScreenshotError, Screenshots };
