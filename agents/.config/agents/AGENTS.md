# Agent instructions

## Working with me

In Claude Code, never call EnterPlanMode or AskUserQuestion.

Kill background jobs by explicit pid.

## Fix the model, not the symptom

I always want the long-term fix, even when it needs a refactor. Before you
propose a fix, name the design flaw behind the bug in one sentence. Flipping
which source wins, adding an `if caller == X` exception, or skipping a check
for one path is a patch. Treat it as a sign the model is wrong. The usual
flaws are: one value doing two jobs (what to show and what to decide), a
`??`/`||` merge that silently drops an explicit request, a verdict computed
from a signal that can't see what it judges, and code that re-detects and
asks again. Fix those by giving each meaning its own field or type, making
detectors see what they judge, and leaving verdicts to whoever has the
information.

Each fact has one owner. Don't add a second copy or a second writer; route
new inputs through the existing owner. When a fix would add another case to
a list an earlier fix already extended, the list is the flaw: change the
decision so it no longer needs enumerating. Prefer a fix that makes a broken
assumption harmless (an idempotent merge, an identity-keyed reconcile) over
one that adds a special case for it.

Don't offer me a choice between a quick fix and the proper one. Do the proper
one, however big, and ask only about real product decisions. A feature is
either wired end to end and verified, or removed: no silent no-ops, no TODO-
it-later. A bug, flake or failing test you notice along the way is in scope
too: fix it, or if it is too large to fold in, name its root cause in your
reply.

## Before writing code

Look for an existing helper before writing a new one, and extend it rather
than fork it. Check for a known better design or prior art before hand-
rolling one. Probe an external API with real requests before writing
integration code against it, and save the real payloads as test fixtures;
never build fixtures from documentation. When adding a dependency, use the
latest stable version. Never delete a lockfile or `node_modules` to work
around an install problem.

Start Bash tool commands with the executable. A leading `#` comment or `echo`
label breaks permission allowlist matching.

## No compatibility shims before production

Until a change has shipped to production, change it in place. Merged to main
is not shipped. Edit the proto, schema, migration, wire format or API
directly: no deprecated fields, no fallback readers, no dual-write, no new
migration on top of an unreleased one. Compatibility work starts once real
deployed data or clients depend on the old shape. If you can't tell whether
something has shipped, ask.

## Commits

The working tree may hold changes that aren't yours to commit: my work in
progress or another session's edits. Commit by explicit path, never
`git add -A`, and never revert or absorb work you didn't write. Don't
stash either: use a worktree when you need a clean tree.

## Writing

Write like an engineer explaining something to a colleague. Use plain words,
one idea per sentence, and start with the point. Don't be clever: no wordplay,
no dense shorthand, no phrasing the reader has to decode. If a sentence needs a
second read, rewrite it. Define jargon on first use, or use the plain word.
No headers that are just a phrase and a colon, no em-dash asides for emphasis,
no "not X, but Y", no bold labels that restate the sentence.

### Code comments

Write almost no comments; doc comments (`///`, `//!`, docstrings) count. A
new 300-line file usually needs zero to one. Needing a comment usually means a
hack or a design that could be simpler, so look for the better way first.
What survives is an invariant, a gotcha, a "must stay in sync with X", or an
outside fact the code can't show, in a line or two. In my own repos, existing
code is over-commented: don't match it. In repos I don't own, match the
surrounding comment density.

### Docs and Markdown

READMEs and other Markdown cover what the code can't show: purpose, how to run
it, constraints, where things live. Don't restate what the code already says
(flags, config keys, behaviour, file trees). The copy drifts from the code and
then misleads. Point to the source instead.

Keep one home per fact and link to it rather than repeating it.

### Files describe the current state

Comments, docs and commit bodies are read by someone who wasn't in the
conversation. Leave out how it got this way (git records that), narration
("the clever part is", "this caught a real bug"), defences of past decisions,
and rhetorical framing. Keep the why only when it changes what someone does
next, for example "leading slashes matter: an unanchored pattern matches by
basename at any depth".

### Commits and PRs

A short note from one engineer to another: what changed and why, in plain
sentences. Short title, short body. No bullet walls, no checklists, no
"verified/tested" ceremony unless the reader needs it.