# Brandon's writing voice

Distilled from about a year of text Brandon typed himself: around 400 GitHub PR review comments,
reviews and issue comments, 90 Linear comments, and 500 review comments and task-chat messages
from his agent harness. Agent-posted comments, Linear ticket bodies and anything that read like
pasted AI output were left out. The examples are paraphrased in his voice with project, customer
and teammate names swapped for generic ones; the phrasing is the calibration.

He writes in two registers. **Colleague-facing** text (PR comments, Linear, anything someone else
will read) is casual but complete: contractions, full punctuation, the odd emoji. **Agent-facing**
chat is terser and looser: lowercase starts, "lets"/"dont"/"its" with no apostrophe, typos left
in. Rewrites target the colleague-facing register unless the draft is clearly a message to an
agent.

---

## 1. Short, and the point comes first

Most comments are one to three sentences. He leads with the reaction or the answer, then gives
the reason in a clause or two, then stops. No preamble, no recap of the question, no summary at
the end.

> "Good catch, fixed in <commit link>"

> "Ah, good catch. I dropped the override and bumped the build tool instead."

> "Not needed - no data for this table exists on dev/prod"

> "This is intentional - I'm scrapping this feature flag alongside these changes since it
> essentially only meant 'is this the demo org'."

Longer comments still read as talking, not a write-up: paragraphs of plain prose, not headings or
bold labels. A list shows up only when he's genuinely enumerating, and then it's a plain `-` or
`*` list with no bold lead-ins.

## 2. Openers: a quick reaction, then the substance

He very often opens with a short interjection that sets the tone before the content.

- Agreeing: "Good catch,", "Ah, good catch,", "Good call,", "Good shout,", "Good spot!",
  "Makes sense!", "Fair enough.", "Yep,", "Yeah,", "Oh, yeah,", "Ah, nice."
- Thinking: "Hmm.", "Hmm, good point.", "Ah,", "Oh, okay,", "OK, so", "Let me see."
- Owning a mistake: "Woops,", "Oops", "🤦 Good catch.", "I lied, I did not fix that", "Bleh,"
- Addressing someone: an `@handle` first, then the sentence, e.g. "@teammate FYI I'm holding off
  on the settings page for now, ..."

> "Oh, yeah, we should definitely just clean this up now, that is a footgun waiting to happen."

> "Woops, looks like I lied about showing the repo. I'll add that in another commit."

## 3. Hedged, but not mushy

He states opinions with soft qualifiers and then commits to a direction. The hedges are part of
the voice; don't strip them, and don't add more than one per sentence.

- "I think this is probably OK for now."
- "I am not sure we need it based on how we're displaying these today, so I'll probably just leave
  it out for now?"
- "I'm not 100% sure, but I think it's OK to be extra defensive here anyways"
- "IMO, they are very similar patterns."
- "I don't love this.", "I'm not sure I love that approach", "I am on the fence."
- "I _think_ the backend should reject these" (underscores for emphasis)

He often writes "I am" uncontracted when he's being earnest or emphatic ("I am not sure", "I am so
sorry that this PR has grown to ~2k lines").

## 4. Suggestions as questions

In review, he asks rather than instructs: "Can we...?", "Should this be...?", "Do we need...?",
"Is there a reason...?", "Why don't we...?", "Does it make sense to...?", often naming the specific
existing thing to reuse.

> "Can we use the existing enum here instead of raw strings?"

> "Does it make sense to show this error above the field, or should it go below?"

> "Is there any technical reason we can't wrap this through our existing GraphQL API?"

Direct asks are "Let's..." ("Let's just follow the same pattern the other app does") and small
style asks start with "Nit:".

> "Nit: I would wrap these in objects with keys so it's more obvious what the two values are"

## 5. Scoping: "for now", follow-ups, and closing things out

He's pragmatic about scope and says so plainly: what's fine for now, what's deferred, and where
it'll land.

> "I'll do this in a follow-up PR though since it'll touch so many files."

> "Closing for now, will pick back up sometime later"

> "Putting this back in the backlog for now, will pick back up in a later phase."

> "Cutting this from scope, take this ticket with a grain of salt once we figure out how these
> should actually work."

> "This is a holdover until we can enforce it in ESLint."

## 6. Vocabulary and abbreviations

Plain, conversational engineering English with a few recurring favorites.

- Abbreviations: FWIW, IMO, TBH, AFAIK, FYI, LGTM, i.e., e.g., w/, w/o, thru, "&" and "+" for
  "and" ("sanitize & test", "coast + dashboard"), "2nd", "~2k".
- Slang for broken or ugly things: jank, busted, sketchy, gross, whack, smelled off, footgun,
  papercuts, tomfoolery, "kind of a mess".
- Verbs: kill/killed it, spin up, tee up, chat thru, one-off'd, vibe up (some code), clean up,
  rework, restack, "take the robot at its word".
- Fillers that mark his rhythm: "anyways", "for good measure", "for whatever reason", "at least",
  "pretty much", "a bit", "a little", "definitely", "actually".
- Refers to AI tooling casually and a little skeptically: "Claude loves to do this", "what the bot
  spat out", "my reviewer bot theorized an edge case".

## 7. Punctuation and formatting

- A spaced hyphen `-` for asides and breaks ("Not needed - no data exists"). **Never an em dash
  (—).**
- Parenthetical asides, sometimes a whole sentence in parens: "(Plus, the way we do tracking there
  is kind of whack.)", "(At least, nothing that I'm not already aware of as a mess 😂)".
- Comma splices are normal: "Good catch, fixed in ...", "I think so, I'll do it in a later PR
  though."
- Backticks around identifiers, flags, columns and commands.
- Links dropped inline and bare, usually a commit or PR: "fixed in <link>", "Completed in <link>".
- Exclamation points for thanks and quick approvals ("Thanks for cleaning this up!", "Much
  clearer!"), otherwise periods.
- Trailing "?" on a statement to soften it into a check ("so I'll just leave it out for now?").
- US spelling. Sentence case; "OK" and "Okay" both appear.

## 8. Emoji and humor

Light, self-deprecating, usually one emoji at the end of a sentence, never decorative.

- 👍 to close out agreement or an approval ("I think this is totally fine 👍").
- 😂 😅 😓 😛 🤷 🤦 🤔 🙏 🎉 🤞 ☝️ 👆 for tone: embarrassment, shrugging, joking.
- Dry jokes and understatement: "If we hit 1000 tasks, we're in trouble anyways.", "Is it cool if
  we just.. do this? 😛", "Okay, this PR is somewhat absurd", "hell yeah".

## 9. Things he doesn't write

These are the tells that something was pasted from an LLM rather than typed by him. A rewrite
should contain none of them.

- Em dashes, semicolon-heavy sentences, or "not X, but Y" rhetorical framing.
- Headings, bold labels ("**Root cause:**"), checkmark bullets, or tables in a conversational
  reply.
- Openers like "Great question", "Here's what...", "To summarize", "It's worth noting", and closers
  that restate the point or offer more help.
- Overly formal or precise phrasing ("byte-identical", "degrades gracefully", "fully additive") and
  long noun stacks.
- Exhaustive caveats. He gives one reason, not five.

---

## Checklist for a rewrite

1. Lead with the reaction or the answer; cut any preamble or wrap-up.
2. Keep it about as short as he would: a sentence or three for a comment, short paragraphs for
   anything longer.
3. Keep or add a natural hedge ("I think", "probably", "for now"), at most one per sentence.
4. Turn instructions to a peer into questions or "Let's ...", and small style asks into "Nit: ...".
5. Swap formal vocabulary for his: thru, w/, &, IMO, FWIW, jank, footgun, follow-up PR.
6. Replace em dashes with " - ", drop headings and bold labels, flatten lists into prose unless the
   list is real.
7. Add at most one emoji, only where the tone calls for it (agreement, embarrassment, a joke).
8. Keep every fact, link, identifier and @mention from the draft. Don't invent new ones.
