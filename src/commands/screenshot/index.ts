import { Args, Flags } from "@oclif/core";
import type { SavedScreenshot } from "../../topics/screenshot/screenshots.js";
import { SwissCommand } from "../../shared/command.js";
import { Dates } from "../../shared/dates/dates.js";
import { Text } from "../../shared/text.js";
import { Screenshots } from "../../topics/screenshot/screenshots.js";

class Screenshot extends SwissCommand {
    /* eslint-disable perfectionist/sort-objects */
    static override args = {
        url: Args.string({
            description:
                "Page to capture: a URL, like localhost:3000/settings or https://example.com, or an HTML file",
            required: true,
        }),
        output: Args.string({
            description:
                "PNG file to write, or a directory to write it in [default: screenshot-<date>-<time>.png]",
        }),
    };
    /* eslint-enable perfectionist/sort-objects */

    static override description = `Take a high-resolution screenshot of a web page in a throwaway Chrome.

Each run starts its own headless Chrome with a new, empty profile, so it never touches the Chrome you're browsing in, and nothing like cookies or logins carries over between runs. The profile is deleted when Chrome exits. It runs the Google Chrome that's already installed, or the one --chrome or SWISS_CHROME points to, so there's no browser to download.

The viewport is 1920x1080 at 2x, like a retina display, so the PNG is 3840x2160 unless you change --width, --height or --scale. --full-page captures the whole scrollable page instead of just the viewport.

The page is captured once it has loaded and its network has gone quiet. --wait-for also waits for an element matching a CSS selector to be visible, and --delay waits a while longer after that, like for an animation. Loading, and --wait-for, each fail after --timeout.

A URL without a scheme is fetched over http when it's localhost or 127.0.0.1, and https otherwise. The PNG's path and size are printed once it's saved.`;

    static override examples = [
        {
            command:
                "<%= config.bin %> <%= command.id %> localhost:3000 ~/Desktop/home.png",
            description: "Capture a local dev server's home page",
        },
        {
            command:
                "<%= config.bin %> <%= command.id %> https://example.com/pricing pricing.png --full-page",
            description: "Capture a whole page, scrolled to the bottom",
        },
        {
            command:
                "<%= config.bin %> <%= command.id %> localhost:3000/reports reports.png --wait-for '[data-testid=chart]' --delay 500ms",
            description:
                "Wait for a chart to render, and its animation to finish",
        },
        {
            command:
                "<%= config.bin %> <%= command.id %> localhost:3000 mobile.png --width 390 --height 844 --scale 3",
            description: "Capture at a phone's size",
        },
    ];

    static override flags = {
        chrome: Flags.string({
            description:
                "Chrome or Chromium executable to run [default: the installed Google Chrome]",
            env: "SWISS_CHROME",
        }),
        delay: Flags.string({
            description:
                "How long to wait once the page is ready before capturing it, like 500ms or 2s",
        }),
        "full-page": Flags.boolean({
            char: "f",
            description:
                "Capture the whole scrollable page instead of just the viewport",
        }),
        headed: Flags.boolean({
            description:
                "Show Chrome's window instead of running it headless, to watch the page load",
        }),
        height: Flags.integer({
            default: 1080,
            description: "Viewport height in CSS pixels",
            min: 1,
        }),
        scale: Flags.integer({
            default: 2,
            description:
                "Device pixels per CSS pixel; the PNG is this many times the viewport's size",
            max: 4,
            min: 1,
        }),
        timeout: Flags.string({
            default: "30s",
            description:
                "How long to wait for the page to load, and for --wait-for, like 30s or 2m",
        }),
        "wait-for": Flags.string({
            char: "w",
            description:
                "CSS selector of an element to wait for to be visible before capturing",
        }),
        width: Flags.integer({
            default: 1920,
            description: "Viewport width in CSS pixels",
            min: 1,
        }),
    };

    async run(): Promise<void> {
        const { args, flags } = await this.parse(Screenshot);
        const timeZone = Dates.timeZone();
        const timeoutMs = Dates.durationMs(flags.timeout, timeZone);
        const delayMs =
            flags.delay == null ? 0 : Dates.durationMs(flags.delay, timeZone);
        const url = await Screenshots.resolveUrl(args.url);
        const file = await Screenshots.outputFile(args.output);
        const chrome = await Screenshots.findChrome(flags.chrome);

        const spinner = this.terminal.spinner({ indicator: "timer" });
        spinner.start(`Capturing ${url}`);
        let screenshot: SavedScreenshot;
        try {
            screenshot = await Screenshots.capture({
                chrome,
                delayMs,
                file,
                fullPage: flags["full-page"],
                headed: flags.headed,
                height: flags.height,
                scale: flags.scale,
                timeout: flags.timeout,
                timeoutMs,
                url,
                waitFor: flags["wait-for"] ?? null,
                width: flags.width,
            });
        } finally {
            spinner.clear();
        }
        if (screenshot.status != null && screenshot.status >= 400) {
            this.warn(`${url} responded with ${screenshot.status}`);
        }
        this.log(
            `Saved ${this.style("bold", Text.displayPath(screenshot.file))} ${this.style("dim", `(${screenshot.width}x${screenshot.height})`)}`
        );
    }
}

export default Screenshot;
