---
name: prune-comments-and-docs
disable-model-invocation: true
context: fork
agent: general-purpose
model: sonnet
effort: high
background: false
argument-hint: "[path|docs]"
description: Sweep and fix comments, docstrings, and markdown docs — trim aggressively, delete stale/completed docs, merge overlapping ones. Applies fixes.
---

# Prune Comments and Docs

Sweep the codebase's prose — comments, docstrings, READMEs, `/docs/` — and **fix it**. This skill writes changes.

Default outcome for any given comment or doc: **delete**. Bias hard toward removal. You should be able to defend everything you *kept*; the cuts justify themselves.

## Quality bar

Keep only:
- **The why** behind a non-obvious choice: hidden constraints, subtle invariants, workarounds with reasons, performance trade-offs, security notes.
- External API contracts that callers actually need.
- Concurrency or ordering assumptions that aren't visible from the code.
- Surprising behavior a reader couldn't reasonably predict from the code itself.

Cut without mercy:
- Restating what the code does (`// loops over items`). Well-named identifiers already do this.
- "added for X feature", "fixes #123", "used by Y", "see PR #456" — belongs in git history, not source.
- Outdated comments referring to removed code, old behavior, renamed identifiers, deprecated paths.
- Migration plans, TODO lists, "next steps" docs whose work is already done.
- Duplicate info across docs — pick one home, delete the rest.
- Docs that restate what the code already says: flag and option lists, config keys, function behaviour, file trees, signatures. The copy drifts and then misleads. Replace with a pointer to the source (`--help`, the config file, the module).
- Clever or compressed prose the reader has to decode. Rewrite it in plain words or cut it.
- Vague, hedging, or generic prose ("this function does some processing").
- Heading-only sections, empty subsections, dead links, orphaned files.
- Comments that "summarize" the next block — the block is right there.

Rarely add:
- An invariant that will bite the next reader if missed.
- A non-obvious constraint that determines the shape of the code.
- A pointer to *where* a load-bearing concept lives, when that's genuinely hard to find.

If removing a comment leaves the code self-explanatory, **just remove it** — don't replace with anything.

## Think before cutting

For every comment, docstring, or doc section:

1. Read the prose.
2. Read the **code it describes**, fully. Function body, surrounding block, callers if relevant.
3. Ask, in order:
   - Is the prose **accurate today**? (If no → fix or delete.)
   - Does it add anything **beyond what the code already shows**? (If no → delete.)
   - Could a competent reader reconstruct this from the code in under a minute? (If yes → delete.)
   - Is it **load-bearing** — would removing it cause a future reader to make a wrong assumption? (If yes → keep, possibly tighten.)
4. Apply the decision.

Do not skim. Do not batch-judge by regex. Each prose chunk is its own decision.

When trimming, prefer one tight sentence over a paragraph. Drop hedges ("might", "could", "perhaps"), drop ceremony ("This function is responsible for..."), drop apologies ("Note that...").

## Scope

Default: the whole repo from the working directory. Honor user args:
- `/prune-comments-and-docs` — whole repo
- `/prune-comments-and-docs src/` — a subtree
- `/prune-comments-and-docs src/foo.ts` — single file
- `/prune-comments-and-docs docs` — only top-level docs and READMEs

Skip:
- `.git/`, `node_modules/`, vendored deps, generated files (`*.generated.*`, `dist/`, `build/`, `target/`, `__pycache__/`)
- Anything matched by `.gitignore`
- Auto-generated docstrings whose format is enforced by tooling (e.g. OpenAPI-generated clients)

**Never touch — these are historical artifacts, not stale prose:**
- License / copyright headers, `LICENSE`, `NOTICE`, `COPYING`, `AUTHORS`
- `CHANGELOG.md` and similar release-history files — entries describing the past are the *point*
- ADRs / decision records (anything in `docs/adr/`, `docs/decisions/`, `*.adr.md`)
- Security policies and advisories (`SECURITY.md`, `docs/security/`)
- Anything marked `<!-- preserve -->` or `<!-- prose-audit:keep -->`
- Anything inside a docs/ directory that is itself the product (a documentation site repo) — when unsure, skip it and say so in the final report

## When uncertain, keep

The bias is delete, but **uncertainty flips that**. If you can't tell whether a comment or doc is load-bearing — keep it, and note it in the post-pass summary as "kept (uncertain)" with a one-line reason. Deleting a load-bearing comment is worse than leaving a redundant one; the user can always nuke a kept item, but they can't easily detect a wrongly-deleted invariant until it bites.

Concretely, default to keep when:
- The comment names a constraint, invariant, or assumption you can't independently verify is still true.
- The doc describes behavior in a part of the codebase you haven't read in this pass.
- The comment was clearly written deliberately (full sentences, careful wording) even if it looks redundant.

## Before you start

1. Run `git status`. If the working tree is dirty, **stop and report** that the user must commit or stash first — this skill rewrites files and prose changes must not tangle with in-flight work.
2. Record the starting commit (`git rev-parse HEAD`). The whole sweep diffs and reverts against it.
3. Tell the user how many files are in scope and roughly how long this will take.

## Process

Work in **passes**, each ending in a commit. Don't try to do everything in one sweep.

### Pass 1 — Top-level docs
Read every file in `docs/`, `README.md`, `CONTRIBUTING.md`, `ARCHITECTURE.md`, `AGENTS.md`/`CLAUDE.md`, and any other root-level markdown (except the never-touch files above).

For each doc:
- Is the described state still the **current state**? If not, fix or delete.
- Is this an applied plan, a completed migration doc, a shipped-feature design doc? **Delete.** Git remembers.
- Does another doc cover the same ground? **Merge** into the better one, delete the other.
- **Did trimming change what the doc *is*?** If you cut a "migration plan" down to just the architecture diagram that remained relevant, the file is no longer a migration plan — it's an architecture doc. Rename **all three**:
  1. **Filename** — `git mv docs/old-name.md docs/new-name.md`
  2. **In-doc H1 / title** — change the `# Old Title` line at the top
  3. **Inbound links** — `grep -r <old-filename>` and update every reference (other docs, code comments, READMEs)

  Same principle applies to section headings inside a doc whose content has shifted.
- Is the doc linked from anywhere? `grep -r <filename>` — update or remove references when you delete, move, or rename it.
- Any heading-only sections, broken internal links, dead anchors? Fix or remove.

Commit at the end of the pass with a message naming what changed.

### Pass 2 — Inline comments and docstrings
File by file. Leaf modules first when there's a natural dependency order.

For each file:
1. Read the whole file.
2. For every comment block (`//`, `/* */`, `#`, `"""`, `<!-- -->`, etc.), apply the **Think before cutting** loop.
3. Apply all decisions for the file in one Edit.
4. Move to the next file.

Group commits by directory or logical area, not per-file. Commit message names the area: `chore: trim prose in src/auth`.

### Pass 3 — Cross-pass consistency, markers, and trail

By now you've corrected, trimmed, renamed, and deleted enough that your picture of what's true in this codebase is sharper than when you started. **Use that picture as a lens** to re-examine prose you haven't touched (and prose you have):

- **Conceptual references** — grep for *prose* mentions of anything you deleted, renamed, or substantially reframed. Not just by filename; by concept. If you deleted `docs/oauth-migration.md`, is another doc still saying "as described in the OAuth migration plan"? If you renamed "workers" to "executors", does some unrelated comment still say "the worker pool"?
- **Contradictions** — if you tightened a comment to say "this queue is FIFO", does some other file's comment imply LIFO? If you corrected the doc on retry semantics, do inline comments elsewhere still describe the old behaviour?
- **Framing drift** — terminology you propagated in earlier passes should be propagated everywhere, not just where you happened to touch first.

Fix each issue inline as you find it. **Stop condition:** if this surfaces more than ~10 follow-up edits, stop and tell the user — that's a signal the original sweep was incomplete, not that this check should expand into a full re-sweep. Better to report it and run again than to chain passes indefinitely.

Then the marker sweep. Grep the repo for: `TODO`, `FIXME`, `XXX`, `HACK`, `NOTE:`, "for now", "temporarily", "workaround", "deprecated".

For each hit:
- Does the noted issue still exist? Check the surrounding code and (if relevant) call sites. If the work was already done → **delete**.
- Still real, has a tracking link → keep, possibly tighten the wording.
- Still real, no tracking → keep it, and list all such items in the final report with the question: link these, or delete them?

Final check: re-resolve all internal doc links and skim each touched file once more for prose that survived only because it wasn't reviewed in isolation.

## Self-correction

If at any point you realize an earlier deletion was wrong — a comment turned out to be load-bearing, a doc you cut was actually referenced from somewhere new — **go back and restore it** before continuing. Don't leave bad cuts in the wake of the sweep just because you've moved on. `git show <start-sha>:path/to/file` gets the prior version.

List restorations in the per-pass summary.

## Output

After each pass:
- Files touched
- `git diff --shortstat` summary
- One line per non-trivial edit, e.g.:
  ```
  docs/oauth-migration.md — deleted (migration completed in 2025-Q3, doc described pre-migration flow)
  docs/queue-redesign.md → docs/queue-architecture.md — renamed; trimmed plan/timeline sections, kept the architecture diagram that's still accurate. 4 inbound links updated.
  src/queue.ts:88 — trimmed 14-line comment to one line naming the FIFO invariant
  README.md — merged "Setup" and "Getting Started"; updated 3 inbound links
  src/legacy.py:42 — removed stale TODO (the referenced refactor shipped)
  ```

Final report (after all passes):
- Total: X files changed, Y lines removed, Z lines added.
- One sentence on the codebase's prose health after the sweep — what shape it's in, what (if anything) you deliberately left alone and why.

## Tone

- Be ruthless. Default is delete. Justify what you **kept**, not what you cut.
- Don't apologize for cuts. Describe them factually.
- If you catch yourself writing "this might be useful later" — delete it. Git recovers anything you need.
- Don't add comments to "make the file look documented." Empty is better than ceremonial.
