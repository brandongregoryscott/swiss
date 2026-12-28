# swiss

A personal multi-tool CLI: a set of command topics, like `zsh`, `jq` and `org`, each a group of small commands.

## Language

**Topic**:
A group of commands under one name, like `zsh` or `jq`, with its own code in `src/topics/<topic>`. Code more than one topic uses is shared, in `src/shared`.
_Avoid_: module, feature, area

### Commands

**Interactive**:
Someone can answer prompts: stdin and stderr are terminals. Prompts, menus and spinners draw on stderr, so a command's results on stdout can be piped while it still asks.
_Avoid_: TTY, attended

**Consent**:
Permission to do something that can't be undone: `--yes`, or answering yes to a confirm that starts on no. Without a terminal or `--yes`, a command stops before doing any work.
_Avoid_: confirmation, approval

**List**:
What a list command shows, like `zsh alias`, `env` or `port`. In a terminal it's a picker where picking something opens it (in VS Code, the browser or, for a note, the clipboard), and it stays open until Escape. With `--table`, or when there's no terminal or the output is piped, it's a table. A search argument matches anything containing it, ignoring case, or a glob when it has `*`, `?` or `[`.
_Avoid_: browser, viewer

**Removal plan**:
What a remove command would do with the names it's given: what it removes, what it can't remove and why (a read-only statement, a worktree with changes), and which names match nothing. Every remove command shows it as a table and asks before acting on it. A name that matches nothing doesn't fail the command; something it can't remove does.
_Avoid_: preview, dry run

**Cancelled**:
A command ended by Escape or by answering no. It says what it didn't do, like "Nothing deleted", and exits 0, unless part of it had already failed.
_Avoid_: aborted

### audio

**Trim**:
Remove only leading and trailing silence, retaining padding and interior pauses. `audio trim` writes separate `-trimmed` files and offers playback of both versions. Originals can be marked for replacement during review; with consent, trimmed audio replaces each marked original and takes its filename, removing the `-trimmed` suffix. `--review-only` reopens existing pairs.

**Classification**:
A sample's category, like one-shot, texture, noise, phrase or fx. `audio classify` lets someone listen, see durations and assign categories in a directory. Assignments stay in memory until the rename plan is reviewed and applied; samples without a category keep their names.

**One-sided**:
A stereo file with sound on only one side, like a mono mic recorded onto a stereo track, so it plays in one ear. Its quieter side is more than 20 dB below the louder one; a real stereo mix keeps them within a few dB. `audio stereo` copies the louder side onto both.
_Avoid_: pseudo stereo, fake stereo, dead channel

### deploy

**Deploy checkout**:
A locked, detached worktree of a repo at `<dir>/<name>`, which a long-running dev environment like Tilt is pointed at once. `deploy use`, `deploy branch` and `deploy reset` move it onto other code, so the environment's config never changes.
_Avoid_: deploy folder, deploy worktree

**Snapshot**:
A commit of a worktree's files as they are on disk, uncommitted and untracked ones included, made from a copy of its index so its own git status doesn't change. No branch points to it; the deploy checkout's HEAD keeps it from being garbage collected.
_Avoid_: stash, WIP commit

**Source**:
What a deploy checkout was last deployed from: a worktree or a branch. `deploy status` compares it with the checkout to say whether deploying again would change anything.
_Avoid_: origin, upstream

### hunk

**Local branch**:
A branch reviewed from your clone, without a pull request: its commits since it split from origin's default branch, or from the branch below it in a stack. Nothing is posted to GitHub or synced with it. Its review is separate from its pull request's.

**Review**:
One pull request or local branch opened in Hunk with `swiss hunk`, and everything saved about it: the notes, each reviewer's report, and the diff they were made on. Opening it again picks the same review back up.
_Avoid_: session, which is Hunk's word for one open window

**Reviewer**:
A prompt in `~/reviewer-agents` that Claude Code runs over a pull request when you ask for it, as `<name>.md` with its settings in frontmatter. It returns comments and a summary, and swiss does the rest. swiss knows nothing about particular reviewers.
_Avoid_: persona, agent, bot

**Note**:
A comment on a line of the diff, from a reviewer or typed by you. A comment a reviewer returned is a note once it's on the diff.
_Avoid_: finding, annotation

**Thread**:
A note and its replies. Resolving one, as done or won't fix, collapses it to a short note that stands in for it on the diff. The side pane has the full text, and reopening puts it back.
_Avoid_: conversation, discussion

**Lost note**:
A note you typed whose line isn't in the pull request's diff any more. The side pane lists it. A reviewer's note is deleted instead.
_Avoid_: stale note, orphan

**Report**:
What one reviewer had to say besides its notes: its summary, how it grouped the files, and comments on files the diff doesn't show. The side pane shows it.
_Avoid_: result, findings

**Cluster**:
Files a reviewer grouped to be read together, with a label and a reason. You can read a review one cluster at a time, with the other files hidden. Files it left out go in a last cluster of their own.
_Avoid_: group, section

**Held note**:
A reviewer's comment that isn't on the diff yet, because its file isn't showing. It's added once the file is.
_Avoid_: pending note

**Fix agent**:
A Claude Code session that fixes the notes you send it, in a checkout of the pull request's branch. swiss opens a new one, or you paste the notes into one that's already running. It replies to the notes, and leaves its changes uncommitted for you. You can talk to it, and it carries on after the review closes.
_Avoid_: reviewer, which only reads

**Viewed**:
A file or hunk you've marked as read. A viewed file is ticked on GitHub too; a viewed hunk is only saved here. A file that changes afterwards isn't viewed any more, and is listed as changed since you viewed it.
_Avoid_: reviewed, which is what a reviewer does

### org

**Syncable repo**:
One of the org's repos that `skipArchived` and `skipForks` don't leave out. The ignore list is chosen from these.
_Avoid_: eligible repo

**Selected repo**:
A syncable repo that the ignore list doesn't match, so `org sync` and `org branches` work on it.
_Avoid_: managed repo, active repo

**Clone**:
A selected repo's checkout at `<rootDir>/<name>`. It's ready to work in when it's a clone of that repo, its default branch is on origin, and it's just been fetched with deleted remote branches pruned; otherwise it's missing or skipped, with the reason.
_Avoid_: checkout, local repo

**Stale branch**:
A local branch whose work is already on the default branch, or that never had any: merged, landed (squash or rebase merged), gone (its upstream was deleted), or unstarted (never committed to, or with no reflog to tell). `org branches` deletes merged and landed ones, and gone and unstarted ones only when asked. A linked worktree with a detached HEAD is stale the same way, by its commit, with unstarted meaning its commit is on another branch or it never moved; `org branches` removes it without deleting any branch.
_Avoid_: old branch, dead branch

### pr

**Status**:
The one thing an open pull request is waiting on, picked in order of what's most worth acting on: ready to merge, changes requested, checks failing, conflicts, commented, approved, awaiting review, no reviewers, or draft. Ready to merge needs a repo you can push to, so a pull request to someone else's repo is at best awaiting review.
_Avoid_: state, review decision

**Waiting**:
How long a pull request has had its status: since the oldest review request still open when it's awaiting review, and otherwise since its last review, or since it was opened or marked ready. Reviews from bots and from its author don't count.
_Avoid_: age, idle time

### zsh

**Startup files**:
The files zsh reads when an interactive login shell starts (`.zshenv`, `.zprofile`, `.zshrc`, in `$ZDOTDIR` when it's set), plus the files of your own they source. `ZshStartup` is the loaded set of them.
_Avoid_: zsh config, dotfiles, rc files

**Statement**:
One parsed command in a startup file, like an alias, function, export, `path` array change or `source`.
_Avoid_: line, entry

**Read-only statement**:
A statement swiss won't change, because it's nested in a function, conditional or loop, or shares its lines with other commands.
_Avoid_: locked, non-editable

**Path addition**:
A directory a statement adds to `PATH`, with where it goes: prepended, appended or replacing it.
_Avoid_: path entry
