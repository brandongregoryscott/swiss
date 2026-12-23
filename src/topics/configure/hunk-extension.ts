import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LinkStatus } from "../../shared/symlink.js";
import { linkEntry } from "../../shared/symlink.js";

type InstalledExtension = {
    path: string;
    status: LinkStatus;
};

class HunkExtension {
    static readonly SOURCE = fileURLToPath(
        new URL("../../../hunk-extensions/review-findings.tsx", import.meta.url)
    );

    static directory(): string {
        return path.join(homedir(), ".config", "hunk", "extensions");
    }

    static async install(
        dir: string = HunkExtension.directory()
    ): Promise<InstalledExtension> {
        await mkdir(dir, { recursive: true });
        const destination = path.join(dir, "review-findings.tsx");
        const status = await linkEntry(
            HunkExtension.SOURCE,
            destination,
            "file"
        );
        return { path: destination, status };
    }
}

export type { InstalledExtension };
export { HunkExtension };
