import { compact, isEmpty, sortBy } from "lodash-es";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { nullIfMissing, UserError } from "../../shared/errors.js";
import { Files } from "../../shared/files.js";
import { Text } from "../../shared/text.js";

type Reviewer = {
    commentPrefix: null | string;
    description: string;
    editsPullRequest: boolean;
    effort: null | string;
    instructionsPath: null | string;
    model: null | string;
    name: string;
    path: string;
    prompt: string;
    tools: string[];
};

type MarkdownFile = {
    body: string;
    fields: null | Record<string, string>;
};

const DEFAULT_TOOLS = ["Read", "Grep", "Glob"];
const FIELDS = [
    "commentPrefix",
    "description",
    "editsPullRequest",
    "effort",
    "instructions",
    "model",
    "tools",
];

class Reviewers {
    static directory(): string {
        return Files.expandHome(
            process.env.SWISS_REVIEWER_AGENTS_DIR ?? "~/reviewer-agents"
        );
    }

    static async instructions(reviewer: Reviewer): Promise<string> {
        if (reviewer.instructionsPath == null) {
            return reviewer.prompt;
        }
        const text = await readFile(reviewer.instructionsPath, "utf8").catch(
            nullIfMissing
        );
        if (text == null) {
            throw new UserError(
                `${reviewer.name} needs ${Text.displayPath(reviewer.instructionsPath)}, which doesn't exist`
            );
        }
        return compact([
            parseMarkdown(text).body,
            `Relative paths in the instructions above start in ${path.dirname(reviewer.instructionsPath)}.`,
            reviewer.prompt,
        ]).join("\n\n");
    }

    static async list(directory = Reviewers.directory()): Promise<Reviewer[]> {
        const entries = await readdir(directory).catch(nullIfMissing);
        const files = (entries ?? []).filter(
            (entry) => entry.endsWith(".md") && entry !== "README.md"
        );
        const reviewers = await Promise.all(
            files.map(async (file) => {
                const filePath = path.join(directory, file);
                return Reviewers.parse(
                    filePath,
                    await readFile(filePath, "utf8")
                );
            })
        );
        return sortBy(reviewers, "name");
    }

    static named(reviewers: Reviewer[], names: string[]): Reviewer[] {
        const missing = names.filter(
            (name) => !reviewers.some((reviewer) => reviewer.name === name)
        );
        if (!isEmpty(missing)) {
            throw new UserError(
                `No reviewer called ${missing.join(" or ")}. There's ${reviewers.map(({ name }) => name).join(", ")}`
            );
        }
        return reviewers.filter(({ name }) => names.includes(name));
    }

    static parse(filePath: string, text: string): Reviewer {
        const { body, fields } = parseMarkdown(text);
        const shownPath = Text.displayPath(filePath);
        const description = fields?.description;
        if (fields == null || description == null) {
            throw new UserError(
                `${shownPath} needs frontmatter with a description`
            );
        }
        const unknown = Object.keys(fields).filter(
            (field) => !FIELDS.includes(field)
        );
        if (!isEmpty(unknown)) {
            throw new UserError(
                `${shownPath} has frontmatter swiss doesn't know: ${unknown.join(", ")}`
            );
        }
        if (isEmpty(body) && fields.instructions == null) {
            throw new UserError(`${shownPath} has no prompt or instructions`);
        }
        return {
            commentPrefix: fields.commentPrefix ?? null,
            description,
            editsPullRequest: fields.editsPullRequest === "true",
            effort: fields.effort ?? null,
            instructionsPath:
                fields.instructions == null
                    ? null
                    : path.resolve(
                          path.dirname(filePath),
                          Files.expandHome(fields.instructions)
                      ),
            model: fields.model ?? null,
            name: path.basename(filePath, ".md"),
            path: filePath,
            prompt: body,
            tools:
                fields.tools == null
                    ? DEFAULT_TOOLS
                    : compact(
                          fields.tools.split(",").map((tool) => tool.trim())
                      ),
        };
    }
}

function parseMarkdown(text: string): MarkdownFile {
    const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
    if (match == null) {
        return { body: text.trim(), fields: null };
    }
    const fields: Record<string, string> = {};
    for (const line of match[1]!.split(/\r?\n/)) {
        const field = /^([\w-]+):\s*(.+?)\s*$/.exec(line);
        if (field != null) {
            fields[field[1]!] = field[2]!.replace(/^(["'])(.*)\1$/, "$2");
        }
    }
    return { body: match[2]!.trim(), fields };
}

export type { Reviewer };
export { Reviewers };
