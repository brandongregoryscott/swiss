import { sortBy } from "lodash-es";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { GitHubRepo } from "../../shared/git/github.js";

type FileCluster = {
    files: string[];
    label: string;
    reason: string;
};

// What a review source has to show about a PR, kept separate from its focus points, which are
// delivered as native Hunk comments instead of written here.
type ReviewFindings = {
    fileClusters?: FileCluster[];
    summary?: string;
};

// One source's findings for a PR, as the pane extension renders them.
type SidecarSection = {
    findings: ReviewFindings;
    source: string;
};

// Sync throughout: the Hunk pane extension reads this through React's useSyncExternalStore,
// which requires a synchronous snapshot, and it only has homedir() to resolve this directory
// itself, so the path can't come from oclif's cacheDir either.
class Sidecar {
    static directory(): string {
        return path.join(homedir(), ".cache", "swiss", "hunk-review");
    }

    static path(
        slug: string,
        prNumber: number,
        source: string,
        dir: string = Sidecar.directory()
    ): string {
        return path.join(dir, `${fileSlug(slug)}-${prNumber}-${source}.json`);
    }

    // Every source's findings for a PR, for the pane to render one section per source.
    static readAllForReview(
        slug: string,
        prNumber: number,
        dir: string = Sidecar.directory()
    ): SidecarSection[] {
        const prefix = `${fileSlug(slug)}-${prNumber}-`;
        let names: string[];
        try {
            names = readdirSync(dir);
        } catch {
            return [];
        }
        const sections = names
            .filter((name) => name.startsWith(prefix) && name.endsWith(".json"))
            .map((name) => {
                const source = name.slice(
                    prefix.length,
                    name.length - ".json".length
                );
                const findings = JSON.parse(
                    readFileSync(path.join(dir, name), "utf8")
                ) as ReviewFindings;
                return { findings, source };
            });
        return sortBy(sections, (section) => section.source);
    }

    static slug(repo: GitHubRepo): string {
        return `${repo.owner}/${repo.name}`;
    }

    static write(
        slug: string,
        prNumber: number,
        source: string,
        findings: ReviewFindings,
        dir: string = Sidecar.directory()
    ): string {
        mkdirSync(dir, { recursive: true });
        const destination = Sidecar.path(slug, prNumber, source, dir);
        writeFileSync(destination, JSON.stringify(findings, null, 2), "utf8");
        return destination;
    }
}

function fileSlug(slug: string): string {
    return slug.replace("/", "__");
}

export type { FileCluster, ReviewFindings, SidecarSection };
export { Sidecar };
