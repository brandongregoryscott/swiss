import { useSyncExternalStore } from "react";
import type { ExtensionPaneProps, HunkExtensionAPI } from "hunkdiff/extension";
import type { SidecarSection } from "../dist/topics/hunk/sidecar.js";
import { Sidecar } from "../dist/topics/hunk/sidecar.js";

let cachedSlug: string | null = null;
let cachedPrNumber: number | null = null;
let cachedSections: SidecarSection[] = [];
const listeners = new Set<() => void>();

function getSections(slug: string, prNumber: number): SidecarSection[] {
    if (cachedSlug !== slug || cachedPrNumber !== prNumber) {
        cachedSlug = slug;
        cachedPrNumber = prNumber;
        cachedSections = Sidecar.readAllForReview(slug, prNumber);
    }
    return cachedSections;
}

function reloadSections(): boolean {
    if (cachedSlug == null || cachedPrNumber == null) return false;
    cachedSections = Sidecar.readAllForReview(cachedSlug, cachedPrNumber);
    for (const listener of listeners) listener();
    return true;
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function useReviewFindings(
    slug: string | null,
    prNumber: number | null
): SidecarSection[] {
    return useSyncExternalStore(subscribe, () =>
        slug != null && prNumber != null ? getSections(slug, prNumber) : []
    );
}

function pathToFileId(
    files: ExtensionPaneProps["files"],
    path: string
): string | null {
    const match = files.find((file) => file.path === path);
    return match ? match.id : null;
}

function FindingsPane({
    review,
    files,
    selectedFileId,
    theme,
    actions,
}: ExtensionPaneProps) {
    const isPullRequest = review && review.kind === "change-request";
    const slug = isPullRequest ? review.repository : null;
    const prNumber = isPullRequest ? Number(review.id.replace(/^#/, "")) : null;
    const sections = useReviewFindings(slug, prNumber);

    if (slug == null || prNumber == null) {
        return (
            <scrollbox scrollY={true} width="100%" height="100%">
                <text
                    content=" This review has no PR metadata for review findings to key off."
                    style={{ fg: theme.text }}
                />
            </scrollbox>
        );
    }

    if (sections.length === 0) {
        return (
            <scrollbox scrollY={true} width="100%" height="100%">
                <text
                    content=" No review findings for this PR yet."
                    style={{ fg: theme.text }}
                />
                <text
                    content=" Run `swiss hunk context-review` or `swiss hunk review`, then use the"
                    style={{ fg: theme.text }}
                />
                <text
                    content=' command palette: "Reload review findings".'
                    style={{ fg: theme.text }}
                />
            </scrollbox>
        );
    }

    const rows: {
        key: string;
        content: string;
        fg: string;
        onPress?: () => void;
    }[] = [];

    for (const section of sections) {
        rows.push({
            key: `${section.source}-header`,
            content: ` ${section.source}`,
            fg: theme.accent,
        });

        if (section.findings.summary) {
            for (const line of section.findings.summary.split("\n")) {
                rows.push({
                    key: `${section.source}-summary-${rows.length}`,
                    content: `  ${line}`,
                    fg: theme.text,
                });
            }
        }

        for (const cluster of section.findings.fileClusters ?? []) {
            rows.push({
                key: `${section.source}-${cluster.label}-header`,
                content: `  ${cluster.label}`,
                fg: theme.text,
            });
            rows.push({
                key: `${section.source}-${cluster.label}-reason`,
                content: `   ${cluster.reason}`,
                fg: theme.text,
            });
            for (const filePath of cluster.files) {
                const fileId = pathToFileId(files, filePath);
                rows.push({
                    key: `${section.source}-${cluster.label}-${filePath}`,
                    content: `    ${filePath}`,
                    fg: fileId === selectedFileId ? theme.accent : theme.text,
                    onPress: fileId
                        ? () => actions.selectFile(fileId)
                        : undefined,
                });
            }
        }

        rows.push({
            key: `${section.source}-spacer`,
            content: "",
            fg: theme.text,
        });
    }

    return (
        <scrollbox scrollY={true} width="100%" height="100%">
            {rows.map((row) => (
                <text
                    key={row.key}
                    content={row.content}
                    style={{ fg: row.fg }}
                    onMouseDown={row.onPress}
                />
            ))}
        </scrollbox>
    );
}

export default function (hunk: HunkExtensionAPI) {
    hunk.registerPane({
        id: "review-findings",
        title: "Review Findings",
        placement: "left",
        component: FindingsPane,
    });

    hunk.registerCommand(
        {
            id: "toggle-review-findings",
            title: "Toggle review findings",
            key: "alt+j",
        },
        (ctx) => ctx.panes.toggle("review-findings")
    );

    hunk.registerCommand(
        { id: "reload-review-findings", title: "Reload review findings" },
        (ctx) => {
            ctx.notify(
                reloadSections()
                    ? "Review findings reloaded"
                    : "No review open yet",
                "info"
            );
        }
    );
}
