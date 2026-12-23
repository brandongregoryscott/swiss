import { isEmpty, last, sortBy } from "lodash-es";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { FocusPoint } from "./comments.js";
import type { ReviewFindings } from "./sidecar.js";
import { UserError } from "../../shared/errors.js";
import { Exec } from "../../shared/exec.js";
import { Text } from "../../shared/text.js";

type Persona = {
    name: string;
    path: string;
};

type ClaudeResult = {
    error?: string;
    is_error: boolean;
    result?: string;
};

type PersonaReview = {
    findings: ReviewFindings;
    focusPoints: FocusPoint[];
};

type ReviewOptions = {
    diff: string;
    dir?: string;
    name: string;
};

const JSON_BLOCK = /```json\s*([\s\S]*?)```/g;

class Personas {
    static directory(env: NodeJS.ProcessEnv = process.env): string {
        return (
            env.SWISS_REVIEWER_AGENTS_DIR ??
            path.join(homedir(), "reviewer-agents")
        );
    }

    static async list(dir: string = Personas.directory()): Promise<Persona[]> {
        const entries = await readdir(dir, { withFileTypes: true }).catch(
            () => []
        );
        return sortBy(
            entries
                .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
                .map((entry) => ({
                    name: entry.name.slice(0, -".md".length),
                    path: path.join(dir, entry.name),
                })),
            (persona) => persona.name
        );
    }

    static async resolve(
        name: string,
        dir: string = Personas.directory()
    ): Promise<Persona> {
        const personas = await Personas.list(dir);
        const match = personas.find((persona) => persona.name === name);
        if (match == null) {
            const available = isEmpty(personas)
                ? `none registered in ${Text.displayPath(dir)}`
                : `available: ${personas.map((persona) => persona.name).join(", ")}`;
            throw new UserError(
                `No persona named "${name}" in ${Text.displayPath(dir)} (${available})`
            );
        }
        return match;
    }

    // Runs a persona's review checklist against diff with `claude --print --restricted`, a
    // headless, tool-free call that can't hang on a permission prompt, piping the prompt via
    // stdin to avoid argv length limits.
    static async review(options: ReviewOptions): Promise<PersonaReview> {
        const persona = await Personas.resolve(options.name, options.dir);
        const guidance = await readFile(persona.path, "utf8");
        const prompt = buildPrompt(guidance, options.diff);
        const output = await Exec.run(
            "claude",
            ["--print", "--output-format", "json", "--restricted"],
            { input: prompt }
        );
        const response = JSON.parse(output) as ClaudeResult;
        if (response.is_error) {
            throw new UserError(
                `Persona "${options.name}" failed: ${response.error ?? response.result ?? "unknown error"}`
            );
        }
        return parseReview(options.name, response.result ?? "");
    }
}

function buildPrompt(guidance: string, diff: string): string {
    return `You are reviewing a pull request's diff using the reviewer checklist below. Flag only what the checklist would flag; don't invent unrelated feedback.

Reviewer checklist:
${guidance}

Diff to review:
${diff}

Respond with a single fenced \`\`\`json code block containing an object of this exact shape, and nothing else of substance outside the block:

{
  "summary": "one paragraph overview, or omit if there's nothing worth saying",
  "fileClusters": [{ "label": "short name", "reason": "why these files are grouped", "files": ["path/a.ts"] }],
  "focusPoints": [{ "file": "path/a.ts", "line": 42, "endLine": 48, "reason": "what to flag here" }]
}

Omit "fileClusters" or "focusPoints" entirely if you have none. "line"/"endLine" are optional; omit them for a file-level point.`;
}

function parseReview(name: string, result: string): PersonaReview {
    const matches = [...result.matchAll(JSON_BLOCK)];
    const lastMatch = last(matches);
    if (lastMatch == null) {
        throw new UserError(
            `Persona "${name}" didn't return a \`\`\`json block; tail of its output: ${result.slice(-400)}`
        );
    }
    let parsed: {
        fileClusters?: ReviewFindings["fileClusters"];
        focusPoints?: FocusPoint[];
        summary?: string;
    };
    try {
        parsed = JSON.parse(lastMatch[1]!);
    } catch {
        throw new UserError(
            `Persona "${name}" returned invalid JSON: ${lastMatch[1]!.slice(-400)}`
        );
    }
    return {
        findings: {
            fileClusters: parsed.fileClusters,
            summary: parsed.summary,
        },
        focusPoints: parsed.focusPoints ?? [],
    };
}

export type { Persona, PersonaReview };
export { Personas };
