---
name: my-voice
description: Rewrite draft text (a PR description, comment reply, Linear comment, doc) in Brandon's own writing voice, modeled on comments he typed himself. `/my-voice refresh` rebuilds the voice profile from fresh samples.
argument-hint: "<draft text> | refresh"
---

Two modes. If the argument is exactly `refresh`, rebuild the profile. Otherwise, treat the
argument (or, with no argument, the draft the conversation is clearly about) as the text to
rewrite.

## Rewrite

Read [voice-profile.md](voice-profile.md) in this skill's directory in full, not a summary of it.
It's the source of truth for "Brandon's voice"; this skill applies it, it doesn't restate it.

Rewrite the draft to match the profile, working through the checklist at its end. Keep every
fact, link, identifier, code block and @mention, and keep the draft's purpose: a PR description
stays a PR description, a reply stays a reply. If the destination has a required structure (a PR
template's headings and checkboxes), keep the structure and rewrite only the prose inside it.

Output only the rewritten text. No preamble, no surrounding quotes or code fence, no notes about
what changed, no restating the profile. Don't post, edit or send it anywhere; the human does that.

## Refresh

The profile is refreshed occasionally, not on every rewrite.

1. Collect samples. This needs an authenticated `gh` and, for Linear, a `LINEAR_API_KEY`:

    ```sh
    node --no-warnings <this skill's dir>/collect-samples.mjs
    ```

    Flags: `--months` (default 12), `--limit` per source and kind (default 250), `--out` (default
    `.samples.json` here, gitignored), `--bootstrapsDb` (default `~/.bootstraps/bootstraps.db`).

    If it prints `Skipped linear: no LINEAR_API_KEY`, the key isn't set up. Create a personal API
    key with Read access at Linear → Settings → Account → Security & access → Personal API keys,
    then put `LINEAR_API_KEY=<key>` in `.env` in this skill's directory (gitignored), or export it.
    The script falls back to `~/.bootstraps/secrets.env`. It uses the Linear GraphQL API directly
    rather than the Linear MCP connector, so it works in headless runs where interactive
    connectors aren't available. A missing source is skipped, not fatal: say so in the report.

2. Spot-check what the filters let through. Every sample in `.samples.json` has `flags` for
   things LLM output tends to have (`em-dash`, `headings`, `bold-labels`, `bulleted`, `long`,
   `llm-phrasing`). Read every flagged sample and drop the ones that read like pasted AI output
   rather than something Brandon typed. Pasted logs or quoted agent output inside an otherwise
   genuine message: keep his words, ignore the paste.

3. Distill. With a few hundred samples, delegate to a subagent with `model: opus`, handing it the
   samples path, the list of samples you dropped in step 2, and the current voice-profile.md to
   revise rather than a paraphrase of either. Rewrite voice-profile.md in the same shape: what he
   does, with short paraphrased examples, then the checklist. Base it on patterns that recur across
   samples, not one-offs. The profile describes how he writes to colleagues; use his chat
   messages to agents only for traits they share with that, and don't describe the looser chat
   habits (dropped apostrophes, lowercase starts, typos). This repo is public: paraphrase every example, swap project, customer and
   teammate names for generic ones, and include no URLs or ticket ids.

4. Report the collector's summary lines and two or three concrete exclusions (one per reason) so
   the human can see the filters working. Don't commit; leave that to the human.

### What the collector filters

| Source     | Kept                                                            | Excluded                                                                                                                           |
| ---------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| GitHub     | His issue/PR comments, review bodies and review comments        | Bodies starting with a bot tag; comments a bootstraps agent posted (matched by URL); generated-by trailers; agent report templates |
| Linear     | His comments                                                    | Every ticket body/description (often pasted from Claude); integration-synced comments                                              |
| Bootstraps | Review comments authored `you`; chat messages he sent to agents | Harness prompts (review dispatches, restarts, brief kickoffs, pre-review requests); messages another agent relayed; task briefs    |
| All        |                                                                 | Duplicates; text that's empty once quotes, code blocks and images are stripped; bare commands like `/review`                       |

Bot tags match `^\[\w+Bot\]` (`[BrandonBot]`, `[VadimBot]`, any future persona) plus `[Agent]`
and `[Claude]`. Add new shapes to `BOT_TAG_PATTERNS` and new harness or agent template openings
to `AGENT_TEMPLATE_PREFIXES` at the top of the script.

### Known gap

The bot-tag and URL filters only catch comments that went through the harness's agent-posting
path. Nothing can detect AI-generated text Brandon pasted into a GitHub or Linear comment by hand
without a tag. That's what the `flags` and the step 2 spot-check are for: they surface likely
pastes for a human-judgment call instead of trusting every untagged sample. Paste-ins without
any of those tells will still get through, so the profile should rest on patterns that recur
across many samples.
