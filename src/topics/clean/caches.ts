import { compact, isEmpty } from "lodash-es";
import path from "node:path";
import { Concurrency } from "../../shared/concurrency.js";
import { settle } from "../../shared/errors.js";
import { CommandError, Exec } from "../../shared/exec.js";
import { Files } from "../../shared/files.js";
import { Cleanup } from "./clean.js";

type CacheTool = {
    clean: string[];
    locate: string[];
    name: string;
    subdirectory?: string;
};

type ToolCache = {
    command: string[];
    name: string;
    path: string;
    size: number;
};

type CacheOutcome =
    | { freed: number; name: string; status: "cleaned" }
    | { name: string; reason: string; status: "error" };

const CACHE_TOOLS: CacheTool[] = [
    {
        clean: ["bun", "pm", "cache", "rm"],
        locate: ["bun", "pm", "cache"],
        name: "Bun",
    },
    {
        clean: ["go", "clean", "-cache"],
        locate: ["go", "env", "GOCACHE"],
        name: "Go builds",
    },
    {
        clean: ["go", "clean", "-modcache"],
        locate: ["go", "env", "GOMODCACHE"],
        name: "Go modules",
    },
    {
        clean: ["brew", "cleanup", "--prune=all"],
        locate: ["brew", "--cache"],
        name: "Homebrew",
    },
    {
        clean: ["npm", "cache", "clean", "--force"],
        locate: ["npm", "config", "get", "cache"],
        name: "npm",
        subdirectory: "_cacache",
    },
    {
        clean: ["pip3", "cache", "purge"],
        locate: ["pip3", "cache", "dir"],
        name: "pip",
    },
    {
        clean: ["uv", "cache", "clean"],
        locate: ["uv", "cache", "dir"],
        name: "uv",
    },
];

class ToolCaches {
    static readonly NAMES = CACHE_TOOLS.map((tool) => tool.name);

    static readonly TIMEOUT_MS = 10 * 60 * 1000;

    static async clean(cache: ToolCache): Promise<CacheOutcome> {
        const outcome = await settle(async () => {
            await run(cache.command, ToolCaches.TIMEOUT_MS);
            const left = (await Files.exists(cache.path))
                ? await Cleanup.diskUsage(cache.path)
                : 0;
            return {
                freed: Math.max(0, cache.size - left),
                name: cache.name,
                status: "cleaned" as const,
            };
        });
        return "name" in outcome ? outcome : { ...outcome, name: cache.name };
    }

    static async find(tools: CacheTool[] = CACHE_TOOLS): Promise<ToolCache[]> {
        const caches = await Promise.all(
            Concurrency.map(tools, Cleanup.CONCURRENCY, measure)
        );
        return compact(caches).filter((cache) => cache.size > 0);
    }
}

async function measure(tool: CacheTool): Promise<null | ToolCache> {
    const located = await run(tool.locate).catch((error: unknown) => {
        if (error instanceof CommandError) {
            return "";
        }
        throw error;
    });
    if (isEmpty(located) || !path.isAbsolute(located)) {
        return null;
    }
    const directory = path.join(located, tool.subdirectory ?? "");
    if (!(await Files.isDirectory(directory))) {
        return null;
    }
    return {
        command: tool.clean,
        name: tool.name,
        path: directory,
        size: await Cleanup.diskUsage(directory),
    };
}

function run(command: string[], timeoutMs?: number): Promise<string> {
    const [program, ...args] = command;
    return Exec.run(program!, args, { timeoutMs });
}

export type { CacheTool, ToolCache };
export { ToolCaches };
