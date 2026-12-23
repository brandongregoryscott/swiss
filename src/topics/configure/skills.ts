import { sortBy } from "lodash-es";
import { mkdir, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { linkEntry } from "../../shared/symlink.js";

type LinkedSkill = {
    name: string;
    path: string;
    status: "added" | "skipped" | "unchanged" | "updated";
};

class Skills {
    static readonly ASSETS = fileURLToPath(
        new URL("../../../assets/skills", import.meta.url)
    );

    static claudeDirectory(env: NodeJS.ProcessEnv = process.env): string {
        return path.join(
            env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), ".claude"),
            "skills"
        );
    }

    static codexDirectory(): string {
        return path.join(homedir(), ".agents", "skills");
    }

    static async link(
        skillsDir: string,
        assetsDir: string = Skills.ASSETS
    ): Promise<LinkedSkill[]> {
        const entries = await readdir(assetsDir, { withFileTypes: true });
        const names = sortBy(
            entries
                .filter((entry) => entry.isDirectory())
                .map((entry) => entry.name)
        );
        await mkdir(skillsDir, { recursive: true });
        const linked: LinkedSkill[] = [];
        for (const name of names) {
            const source = path.join(assetsDir, name);
            const destination = path.join(skillsDir, name);
            linked.push({
                name,
                path: destination,
                status: await linkEntry(source, destination, "dir"),
            });
        }
        return linked;
    }
}

export { Skills };
export type { LinkedSkill };
