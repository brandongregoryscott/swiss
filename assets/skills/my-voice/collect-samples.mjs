import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const SKILL_DIR = import.meta.dirname;

const BOT_TAG_PATTERNS = [/^\[\w+Bot\]/i, /^\[Agent\]/i, /^\[Claude\]/i];

const GENERATED_TRAILER_PATTERNS = [
    /Generated with \[?Claude Code/i,
    /Co-Authored-By: Claude/i,
];

const AGENT_TEMPLATE_PREFIXES = [
    "Start on this task.",
    "The harness restarted",
    "Carry on with the task",
    "Your usage limit has reset",
    "The last turn ended because",
    "This task's worktree just moved",
    "Take screenshots of",
    "The GitHub Actions check",
    "Code review on ",
    "You reviewed pull request",
    "You pre-reviewed pull request",
    "Review pull request #",
    "Pre-review pull request #",
    "Read the pull request context above",
    "The pull request context above",
    "Personal-style and code-organization pass",
];

const RELAY_TOOLS = {
    mcp__bootstraps__create_task: ["brief", "firstMessage"],
    mcp__bootstraps__message_task: ["message"],
    mcp__bootstraps__spawn_agent: ["brief"],
};

const LLM_PHRASES = [
    /\bHere's (a|the|what)\b/,
    /\bKey (changes|points|takeaways)\b/i,
    /\bIn summary\b/i,
    /\bTL;DR\b/,
    /\bdelve\b/i,
    /\bGreat question\b/i,
];

const { values: options } = parseArgs({
    options: {
        bootstrapsDb: {
            default: path.join(homedir(), ".bootstraps", "bootstraps.db"),
            type: "string",
        },
        limit: { default: "250", type: "string" },
        months: { default: "12", type: "string" },
        out: {
            default: path.join(SKILL_DIR, ".samples.json"),
            type: "string",
        },
    },
});

const limit = Number(options.limit);
const since = new Date();
since.setMonth(since.getMonth() - Number(options.months));

const collected = await Promise.all([
    collectSource("github", collectGithub),
    collectSource("linear", collectLinear),
    collectSource("bootstraps", collectBootstraps),
]);

const agentPostedUrls = new Set(
    collected.flatMap((source) => source.agentPostedUrls ?? [])
);
const seen = new Set();
const included = [];
const excluded = [];
for (const { records, skipped, source } of collected) {
    if (skipped != null) {
        console.warn(`Skipped ${source}: ${skipped}`);
    }
    for (const record of records) {
        const reason =
            record.reason ??
            exclusionReason(record) ??
            (record.source === "github" && agentPostedUrls.has(record.url)
                ? "agent-posted"
                : undefined);
        if (reason != null) {
            excluded.push({ ...record, raw: truncate(record.raw), reason });
            continue;
        }
        const key = normalize(record.text);
        if (seen.has(key)) {
            excluded.push({
                ...record,
                raw: truncate(record.raw),
                reason: "duplicate",
            });
            continue;
        }
        seen.add(key);
        included.push({ ...record, flags: llmFlags(record.raw) });
    }
}

const kept = included
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .reduce((byKind, record) => {
        const list = (byKind[`${record.source}/${record.kind}`] ??= []);
        if (list.length < limit) {
            list.push(record);
        }
        return byKind;
    }, {});
const samples = Object.values(kept)
    .flat()
    .map(({ raw, ...record }) => record);

writeFileSync(
    options.out,
    JSON.stringify(
        { excluded, generatedAt: new Date().toISOString(), samples },
        null,
        2
    )
);
printReport(samples, excluded);

async function collectSource(source, collect) {
    try {
        return { source, ...(await collect()) };
    } catch (error) {
        return { records: [], skipped: error.message, source };
    }
}

async function collectGithub() {
    const records = [];
    let before = null;
    while (true) {
        const page = gh(
            `query($before: String) { viewer { issueComments(last: 100, before: $before) {
                pageInfo { hasPreviousPage startCursor }
                nodes { body createdAt url }
            } } }`,
            { before }
        ).viewer.issueComments;
        const nodes = page.nodes.filter(
            (node) => new Date(node.createdAt) >= since
        );
        records.push(
            ...nodes.map((node) => record("github", "issue-comment", node))
        );
        if (
            !page.pageInfo.hasPreviousPage ||
            nodes.length < page.nodes.length
        ) {
            break;
        }
        before = page.pageInfo.startCursor;
    }

    const login = gh("{ viewer { login } }", {}).viewer.login;
    let after = null;
    while (true) {
        const page = gh(
            `query($after: String, $search: String!, $login: String!) {
                search(query: $search, type: ISSUE, first: 25, after: $after) {
                    pageInfo { hasNextPage endCursor }
                    nodes { ... on PullRequest {
                        reviews(author: $login, first: 20) { nodes {
                            body createdAt url
                            comments(first: 50) { nodes { body createdAt url } }
                        } }
                    } }
                }
            }`,
            {
                after,
                login,
                search: `is:pr reviewed-by:${login} updated:>=${since.toISOString().slice(0, 10)}`,
            }
        ).search;
        for (const pull of page.nodes) {
            for (const review of pull.reviews?.nodes ?? []) {
                if (review.body.trim() !== "") {
                    records.push(record("github", "review", review));
                }
                records.push(
                    ...review.comments.nodes.map((comment) =>
                        record("github", "review-comment", comment)
                    )
                );
            }
        }
        if (!page.pageInfo.hasNextPage) {
            break;
        }
        after = page.pageInfo.endCursor;
    }
    return { records };
}

async function collectLinear() {
    const apiKey = linearApiKey();
    if (apiKey == null) {
        throw new Error(
            "no LINEAR_API_KEY. Create a personal API key with Read access at https://linear.app/settings/account/security, then put LINEAR_API_KEY=<key> in " +
                path.join(SKILL_DIR, ".env")
        );
    }
    const records = [];
    let after = null;
    while (true) {
        const page = await linear(
            apiKey,
            `query($after: String, $since: DateTimeOrDuration) { comments(
                first: 100, after: $after, orderBy: createdAt,
                filter: { user: { isMe: { eq: true } }, createdAt: { gte: $since } }
            ) {
                pageInfo { hasNextPage endCursor }
                nodes { body createdAt url botActor { name } externalUser { name } }
            } }`,
            { after, since: since.toISOString() }
        );
        records.push(
            ...page.comments.nodes.map((node) => ({
                ...record("linear", "comment", node),
                reason:
                    node.botActor != null || node.externalUser != null
                        ? "integration"
                        : undefined,
            }))
        );
        if (!page.comments.pageInfo.hasNextPage) {
            break;
        }
        after = page.comments.pageInfo.endCursor;
    }

    const issues = await linear(
        apiKey,
        `query($since: DateTimeOrDuration) { issues(
            first: 50, orderBy: createdAt,
            filter: { creator: { isMe: { eq: true } }, createdAt: { gte: $since } }
        ) { nodes { description createdAt url } } }`,
        { since: since.toISOString() }
    );
    records.push(
        ...issues.issues.nodes
            .filter((issue) => (issue.description ?? "").trim() !== "")
            .map((issue) => ({
                ...record("linear", "ticket-body", {
                    ...issue,
                    body: issue.description,
                }),
                reason: "ticket-body",
            }))
    );
    return { records };
}

async function collectBootstraps() {
    if (!existsSync(options.bootstrapsDb)) {
        throw new Error(`no database at ${options.bootstrapsDb}`);
    }
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(options.bootstrapsDb, { readOnly: true });
    const records = [];

    const agentPostedUrls = db
        .prepare(
            `SELECT external_url AS url FROM review_threads
             WHERE origin != 'user' AND external_url IS NOT NULL`
        )
        .all()
        .map((row) => row.url);

    const reviewComments = db
        .prepare(
            `SELECT c.body, c.created_at AS createdAt, t.file_path AS filePath, t.external_url AS url
             FROM review_comments c JOIN review_threads t ON t.id = c.thread_id
             WHERE c.author = 'you' AND c.created_at >= ?`
        )
        .all(since.toISOString());
    records.push(
        ...reviewComments.map((row) =>
            record("bootstraps", "review-comment", row)
        )
    );

    const relayed = new Set();
    const relayRows = db
        .prepare(
            `SELECT json_extract(c.value, '$.name') AS name, json_extract(c.value, '$.input') AS input
             FROM events e, json_each(json_extract(e.payload, '$.message.content')) c
             WHERE e.type = 'assistant' AND json_extract(c.value, '$.type') = 'tool_use'
               AND json_extract(c.value, '$.name') IN (${Object.keys(
                   RELAY_TOOLS
               )
                   .map(() => "?")
                   .join(", ")})`
        )
        .all(...Object.keys(RELAY_TOOLS));
    for (const row of relayRows) {
        const input = JSON.parse(row.input);
        for (const field of RELAY_TOOLS[row.name]) {
            if (typeof input[field] === "string") {
                relayed.add(normalize(input[field]));
            }
        }
    }

    const briefs = new Set(
        db
            .prepare("SELECT brief FROM tasks WHERE brief IS NOT NULL")
            .all()
            .map((row) => normalize(row.brief))
    );

    const messages = db
        .prepare(
            `SELECT e.id, e.created_at AS createdAt, json_extract(e.payload, '$.message.content') AS content,
                    EXISTS (SELECT 1 FROM dispatches d WHERE d.event_id = e.id) AS isDispatch
             FROM events e
             WHERE e.type = 'user' AND json_extract(e.payload, '$.priority') IS NOT NULL
               AND e.created_at >= ?`
        )
        .all(since.toISOString());
    const counts = new Map();
    for (const message of messages) {
        message.body = messageText(message.content);
        const key = normalize(message.body);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const message of messages) {
        const key = normalize(message.body);
        let reason;
        if (briefs.has(key)) {
            reason = "task-brief";
        } else if (message.isDispatch) {
            reason = "review-dispatch";
        } else if (relayed.has(key)) {
            reason = "agent-relay";
        } else if (counts.get(key) > 1 && message.body.length > 150) {
            reason = "agent-template";
        }
        records.push({ ...record("bootstraps", "chat", message), reason });
    }
    db.close();
    return { agentPostedUrls, records };
}

function record(source, kind, { body, createdAt, url }) {
    return {
        createdAt,
        kind,
        raw: body,
        source,
        text: clean(body),
        url: url ?? undefined,
    };
}

function exclusionReason({ raw, text }) {
    const lead = raw.trimStart();
    if (BOT_TAG_PATTERNS.some((pattern) => pattern.test(lead))) {
        return "bot-tag";
    }
    if (GENERATED_TRAILER_PATTERNS.some((pattern) => pattern.test(raw))) {
        return "generated-trailer";
    }
    if (AGENT_TEMPLATE_PREFIXES.some((prefix) => lead.startsWith(prefix))) {
        return "agent-template";
    }
    if (text.split(/\s+/).filter(Boolean).length < 2) {
        return "empty";
    }
    if (/^[/@][\w-]+(\s+[\w-]+)?$/.test(text)) {
        return "command";
    }
    return undefined;
}

function clean(body) {
    return body
        .replace(/\r/g, "")
        .replace(/^Likely repo\(s\):[^\n]*\n+/, "")
        .replace(/```[\s\S]*?```/g, "[code block]")
        .replace(/^\s*>.*$/gm, "")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/<[^>]+>/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

function llmFlags(raw) {
    const flags = [];
    if (raw.length > 1000) {
        flags.push("long");
    }
    if ((raw.match(/^\s*([-*]|\d+\.)\s/gm) ?? []).length >= 3) {
        flags.push("bulleted");
    }
    if (/^#{1,6}\s/m.test(raw)) {
        flags.push("headings");
    }
    if ((raw.match(/\*\*[^*\n]+:\*\*/g) ?? []).length >= 2) {
        flags.push("bold-labels");
    }
    if (raw.includes("—")) {
        flags.push("em-dash");
    }
    if (LLM_PHRASES.some((pattern) => pattern.test(raw))) {
        flags.push("llm-phrasing");
    }
    return flags;
}

function messageText(content) {
    try {
        const parts = JSON.parse(content);
        return parts
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("\n");
    } catch {
        return content ?? "";
    }
}

function gh(query, variables) {
    const args = ["api", "graphql", "-f", `query=${query}`];
    for (const [name, value] of Object.entries(variables)) {
        if (value != null) {
            args.push("-f", `${name}=${value}`);
        }
    }
    return JSON.parse(
        execFileSync("gh", args, {
            encoding: "utf8",
            maxBuffer: 64 * 1024 * 1024,
        })
    ).data;
}

async function linear(apiKey, query, variables) {
    const response = await fetch("https://api.linear.app/graphql", {
        body: JSON.stringify({ query, variables }),
        headers: { Authorization: apiKey, "Content-Type": "application/json" },
        method: "POST",
    });
    const json = await response.json();
    if (json.errors != null) {
        throw new Error(json.errors.map((error) => error.message).join("; "));
    }
    return json.data;
}

function linearApiKey() {
    if (process.env.LINEAR_API_KEY) {
        return process.env.LINEAR_API_KEY;
    }
    for (const file of [
        path.join(SKILL_DIR, ".env"),
        path.join(homedir(), ".bootstraps", "secrets.env"),
    ]) {
        if (!existsSync(file)) {
            continue;
        }
        const match = readFileSync(file, "utf8").match(
            /^LINEAR_API_KEY=(.+)$/m
        );
        if (match != null) {
            return match[1].trim().replace(/^["']|["']$/g, "");
        }
    }
    return null;
}

function normalize(text) {
    return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function truncate(text, length = 300) {
    return text.length > length ? `${text.slice(0, length)}…` : text;
}

function printReport(samples, excluded) {
    const rows = new Map();
    const row = ({ kind, source }) => {
        const key = `${source}/${kind}`;
        if (!rows.has(key)) {
            rows.set(key, { excluded: {}, flagged: 0, included: 0 });
        }
        return rows.get(key);
    };
    for (const sample of samples) {
        row(sample).included++;
        row(sample).flagged += sample.flags.length > 0 ? 1 : 0;
    }
    for (const record of excluded) {
        const counts = row(record).excluded;
        counts[record.reason] = (counts[record.reason] ?? 0) + 1;
    }
    console.log(`Wrote ${options.out}`);
    for (const [key, { excluded, flagged, included }] of [...rows].sort()) {
        const reasons = Object.entries(excluded)
            .map(([reason, count]) => `${reason} ${count}`)
            .join(", ");
        console.log(
            `${key}: ${included} included (${flagged} flagged for spot-check), excluded: ${reasons || "none"}`
        );
    }
}
