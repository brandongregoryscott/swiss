import { compact, first, isEmpty, partition } from "lodash-es";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { FixWorktree } from "./fix-worktree.js";
import type { Note } from "./notes.js";
import type { ReviewedBranch } from "./review-store.js";
import { Clipboard } from "../../shared/clipboard.js";
import { Exec } from "../../shared/exec.js";
import { FixWorktrees } from "./fix-worktree.js";
import { Notes } from "./notes.js";
import { Patch } from "./patch.js";
import { ReviewStore } from "./review-store.js";

type FixOptions = {
    clone: string;
    notes: Note[];
    reviewed: ReviewedBranch;
    sessionId: null | string;
    store: ReviewStore;
    worktree: FixWorktree;
};

type PromptOptions = {
    // Null when it's for an agent that's already running, wherever that is.
    worktree: FixWorktree | null;
} & Omit<FixOptions, "clone" | "worktree">;

type ScriptOptions = {
    directory: string;
    name: string;
    path: string;
    promptFile: string;
};

type SectionContext = {
    patch: string | undefined;
    saved: Note[];
};

const CONTEXT_LINES = 3;

// Terminals `open` can hand a script to by name. Any other gets the default one.
const TERMINAL_APPS: Record<string, string> = {
    Apple_Terminal: "Terminal",
    ghostty: "Ghostty",
    "iTerm.app": "iTerm",
};

// Sending notes to a Claude Code session that fixes them, either a new one or one you paste them into.
class Fix {
    // Notes that can be sent, yours first. Ones posted to GitHub still need fixing. A reply goes with
    // the note it answers, so it's only here itself when that note can't be sent.
    static candidates(notes: Note[]): Note[] {
        const fixable = Notes.open(notes).filter(
            ({ author, path: file, status }) =>
                status === "placed" && file != null && author !== Notes.FIXER
        );
        const keys = new Set(fixable.map(({ key }) => key));
        const sendable = fixable.filter(
            (note) =>
                note.parentKey == null || !keys.has(Notes.root(notes, note).key)
        );
        return partition(sendable, Notes.isYours).flat();
    }

    // Copies what a new session would be sent, to paste into one that's already running.
    static async copy(options: Omit<PromptOptions, "worktree">): Promise<void> {
        const { notes, store } = options;
        await Clipboard.copy(Fix.prompt({ ...options, worktree: null }));
        markSent(store, notes);
    }

    // Whether it has been sent, with nothing from you in its thread since.
    static isSent(notes: Note[], note: Note): boolean {
        const { sentAt } = note;
        return (
            sentAt != null &&
            !Notes.replies(notes, note).some(
                ({ createdAt, source }) =>
                    source === "user" && createdAt > sentAt
            )
        );
    }

    static prompt(options: PromptOptions): string {
        const { notes, reviewed, sessionId, store, worktree } = options;
        const { branch, number, repo, title } = reviewed;
        const name = `${repo.owner}/${repo.name}`;
        const saved = store.notes();
        const files = store.files();
        return compact([
            `Fix the review comments below on ${number == null ? `a branch of ${name}` : `${name}#${number}, "${title}"`}. ${
                worktree == null
                    ? `They're on ${number == null ? "" : "its branch, "}${branch}. If that isn't what's checked out here, tell me before changing anything.`
                    : `${number == null ? worktree.branch : `Its branch, ${worktree.branch},`} is checked out here.`
            }`,
            [
                "- Fix only what the comments ask for. If one is wrong, unclear or needs a decision, leave the code alone and say why.",
                "- Line numbers are from the version that was reviewed, so find the code by its text if it has moved.",
                "- Run the tests and checks that cover what you change.",
                "- Don't commit, push or post anything to GitHub. I'll look over the changes first.",
                worktree == null
                    ? "- Keep any uncommitted changes that are already here."
                    : worktree.changedFiles === 0
                      ? null
                      : "- There are already uncommitted changes here. Keep them.",
                "- Finish with one line per comment on what you did.",
            ]
                .filter((line) => line != null)
                .join("\n"),
            sessionId == null || !notes.some(hasSessionNote)
                ? null
                : `After each comment with a reply ID, tell me what you did in the review I have open, by running:\n\nhunk session comment add ${sessionId} --reply-to <reply ID> --author "${Notes.FIXER}" --summary "<one sentence>"\n\nIf one fails, I've resolved that comment, hidden its file or closed the review, so don't try it again.`,
            ...notes.map((note, index) =>
                section(note, index + 1, {
                    patch: files.find(({ path: file }) => file === note.path)
                        ?.patch,
                    saved,
                })
            ),
        ]).join("\n\n");
    }

    static script(options: ScriptOptions): string {
        const { directory, name, path: searchPath, promptFile } = options;
        return `#!/bin/bash
export PATH=${quote(searchPath)}
cd ${quote(directory)} || exit 1
claude "$(cat ${quote(promptFile)})" --name ${quote(name)} --allowedTools "Bash(hunk session comment add *)"
exec "\${SHELL:-/bin/zsh}" -l
`;
    }

    // Opens Claude Code in a new terminal window, leaving Hunk where it is.
    static async start(options: FixOptions): Promise<void> {
        const { clone, notes, reviewed, store, worktree } = options;
        if (worktree.isNew) {
            await FixWorktrees.create(reviewed, worktree, clone);
        }
        const promptFile = path.join(store.directory, "fix.md");
        const script = path.join(store.directory, "fix.command");
        await writeFile(promptFile, Fix.prompt(options), { mode: 0o600 });
        await writeFile(
            script,
            Fix.script({
                directory: worktree.directory,
                name: `Fix ${reviewed.number == null ? reviewed.branch : `#${reviewed.number}`}`,
                path: process.env.PATH ?? "",
                promptFile,
            }),
            { mode: 0o700 }
        );
        const app = TERMINAL_APPS[process.env.TERM_PROGRAM ?? ""];
        // A terminal that wasn't running can be started with this environment, and the token in it is
        // only for Hunk.
        await Exec.run("open", [...(app == null ? [] : ["-a", app]), script], {
            env: {
                GH_TOKEN: undefined,
                [ReviewStore.ENVIRONMENT_VARIABLE]: undefined,
            },
        });
        markSent(store, notes);
    }
}

function markSent(store: ReviewStore, notes: Note[]) {
    const sent = new Set(notes.map(({ key }) => key));
    const sentAt = new Date().toISOString();
    store.updateNotes((current) =>
        current.map((note) => (sent.has(note.key) ? { ...note, sentAt } : note))
    );
    store.clearSelection();
}

function section(note: Note, number: number, context: SectionContext): string {
    const { patch, saved } = context;
    const parent = saved.find(({ key }) => key === note.parentKey);
    const replies = Notes.replies(saved, note);
    const isRemoved = note.side === "old";
    const excerpt = patch == null ? null : excerptOf(patch, note);
    return compact([
        `## ${number}. ${note.path!}:${note.line}${isRemoved ? " (line number before the change)" : ""}`,
        note.sessionNoteId == null ? null : `Reply ID: ${note.sessionNoteId}`,
        excerpt == null ? null : fenced(excerpt),
        parent == null ? null : comment(parent),
        comment(note),
        ...replies.map(comment),
    ]).join("\n\n");
}

function comment(note: Note): string {
    const author = note.source === "user" ? "Me" : note.author;
    return compact([`${author}: ${note.summary}`, note.details]).join("\n\n");
}

function excerptOf(patch: string, note: Note): null | string {
    const lines = Patch.lines(patch);
    const index = lines.findIndex((line) => line[note.side] === note.line);
    if (index === -1) {
        return null;
    }
    const { hunk } = lines[index]!;
    return lines
        .slice(Math.max(0, index - CONTEXT_LINES), index + CONTEXT_LINES + 1)
        .filter((line) => line.hunk === hunk)
        .map(({ kind, text }) => `${Patch.MARKS[kind]}${text}`)
        .join("\n");
}

// Longer than any run of backticks in the code, so the code can't end the block early.
function fenced(code: string): string {
    const longest = Math.max(
        2,
        ...[...code.matchAll(/`+/g)].map((run) => first(run)!.length)
    );
    const fence = "`".repeat(longest + 1);
    return `${fence}diff\n${code}\n${fence}`;
}

function hasSessionNote(parameter: Note): boolean {
    const { sessionNoteId } = parameter;

    return sessionNoteId != null && !isEmpty(sessionNoteId);
}

function quote(text: string): string {
    return `'${text.replaceAll("'", `'\\''`)}'`;
}

export { Fix };
