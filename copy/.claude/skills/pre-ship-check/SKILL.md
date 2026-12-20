---
name: pre-ship-check
disable-model-invocation: true
argument-hint: "[session|pr|since-last]"
description: Pre-ship review of the current change against the quality bar (simplicity, architecture, conventions, edge cases, bugs, CI). Reports only, never auto-fixes.
---

# Pre-Ship Check

Pre-ship review of what changed in this session or PR. Reports findings — does not fix.

The user's bar — **enforce as hard rules, not preferences.** A finding that violates one is a `[blocker]`, not a nitpick.

- **No bandaids — ever.** The correct fix is the answer regardless of effort or diff size. Papering over the cause instead of fixing it is a blocker, full stop.
- **No half-done work** — no dead code, commented-out blocks, or abandoned old approaches sitting beside the new; no rename / migration / refactor applied to only some callers.
- **Match existing patterns by default**, but take a genuinely better approach when the win is real — and apply it consistently; don't leave the codebase split between old and new.
- **Delete, don't rearrange.** Refactor when the change demands it; hunt the move that *deletes* complexity (whole branches, helpers, layers disappear), not the one that patches around the existing shape to keep the diff small.
- **No churn.** Reshaping *working* code into a different-but-not-better shape is a `[blocker]`: renames for taste, a restructure with no behaviour or clarity win, reformatting that pollutes `git blame`. The test: did this change need to happen, and is the new shape *actually* better — or just different? A real refactor deletes complexity; churn only rearranges it.
- Always ask: did this change need to happen at all? Is there a simpler, more direct shape? Are we fixing the cause or a symptom?

## Scope

**Precondition:** `git rev-parse HEAD` must succeed. If not (no repo, or no commits yet), say so in one line and stop.

Injected live at invocation (literal backtick-bang below means this harness
doesn't inject — run the commands yourself; wording mirrored in
diff-review/SKILL.md):

- branch: !`git branch --show-current 2>/dev/null || echo "(not a git repo)"`

Pick the smallest scope that covers what's shipping. Honor an arg (`session` / `pr` / `since-last`); otherwise infer and state the choice in one line before running:

- **session** — files this conversation touched (default mid-session).
- **pr** — changes since the merge base (default on a feature branch with no in-session edits).
- **since-last** — diff since the previous `/pre-ship-check`.

Resolution mechanics, fallbacks, untracked-file inclusion, and the never-green-on-empty-diff rules are in [SCOPE.md](SCOPE.md) — follow it exactly. A scope that silently collapses to an empty diff must **never** emit READY. Also load the dismissed-findings file (SCOPE.md) — a finding the user already dismissed stays out of the report unless its cited code changed since.

## Phase 1 — Understand

Build the picture before judging — pattern-matching without context misses real bugs.

- **Triage first.** `git diff --stat`. Review generated / vendored / lockfile / snapshot paths at stat level only (state which you skipped); read the highest-risk files in full. Keep callee and callers in one context — don't fan out to subagents; correctness needs them read together.
- **Read every changed file in scope in full**, not just the hunks — context above and below matters.
- **Large scope degrades honestly.** Past ~30 changed files or ~2,000 changed lines, full reads of everything won't fit: read the highest-risk files in full, the rest at hunk-plus-enclosing-function level, and say so in the report header. Never silently skim and report as if everything was read.
- **Read what was deleted**, not just what was added (`git diff` / `git log -p`) — regressions hide in deletions.
- **Follow the trail — callers, twins, fan-out.** Run the full walk in [TWINS.md](TWINS.md) for every changed function, type, export, schema field, or flag: callers read against the new behaviour, the twin sweep with its same-reason gate (the §2 steelman, backwards), and the fan-out completeness check. Caller breaks land in §5–6; a twin left behind or a missed fan-out member lands in §1.
- **Read 2–3 sibling files** in the same directory to lock in local conventions before judging style.

## Phase 2 — Checks

Run independent checks in parallel (Bash, Grep, Read). An empty section means "nothing found," not "didn't look" — don't pad.

Diff-level bugs and reuse / simplification are also `/diff-review`'s and `/simplify`'s domain. This is a self-contained ship gate, not a substitute — for a deeper line-by-line pass, defer to those.

### 1. Half-finished work
- Dead code, unused imports / vars / exports introduced here; commented-out blocks
- New `TODO` / `FIXME` / `XXX`, or "temporarily" / "for now" / "hack" / "workaround" in new code
- Old implementation still wired up alongside the new one (parallel paths, deprecated branches)
- Rename or signature change applied to some callers but not all
- **Twin left behind (shotgun surgery)** — a twin from the Phase 1 walk ([TWINS.md](TWINS.md) §2) that didn't move in lockstep, so the two now silently disagree: a literal bumped here and stale there, an enum case handled in the new `switch` but not its sibling, server validation tightened while the client copy still passes the old shape. A downstream consumer (above) breaks loudly; a parallel *implementation* left to diverge is a latent bug — **`[blocker]`**. (Same-reason gate applies, or it isn't a twin.)
- **Incomplete fan-out** — the fan-out walk's finding ([TWINS.md](TWINS.md) §3): a new cross-cutting rule applied to most of a category but missing on one or more members, invisible because the gap has no diff signal. Severity = consequence: a skipped auth / tenant / validation / permission check is a **`[blocker]`**; a missing log line is a `[note]`.
- **Adjacent rot** — dead branches, abandoned old paths, deprecated helpers in files you already opened, even if pre-existing. Bounded to those files; don't audit the whole repo.

### 2. Simplicity

These hunt **accidental complexity** — what the *solution* piled on, not what the problem demands, all passing review because it *looks like* engineering. Run the steelman (below) before flagging any. (Same taxonomy as diff-review's tells — ANGLES.md's Simplification lens is canonical; keep in sync.)

- **Speculative generality** — a strategy / registry / interface built for the 2nd and 3rd case when only the 1st exists (a `PaymentProvider` with one impl). Abstract on the *third* instance. One adapter = hypothetical seam; two = real.
- **Premature configuration** — a flag / option / param with one value tree-wide and no second coming (`mode: "v2"`, read once). Inline it.
- **Indirection theater** — a layer / wrapper / manager that adds a hop but makes no decision (`UserManager.getUser` → `repo.findById`). A pure pass-through deletes cleanly.
- **Pattern cargo-cult** — Observer / event-bus / Repository / CQRS where a direct call would do. The pattern's *name* is the only justification on offer — that isn't one.
- **Over-defensive code** — re-validating already-validated data, try/catch around an infallible call, a branch for input the call sites can't produce.
- **Reinventing the wheel** — hand-rolled polling / debounce / retry / deep-clone / state machine / async pool when an installed dep or the stdlib does it (check the manifest first), or a homegrown approach where an established algorithm / data structure / technique is clearly better. **Carve-out:** documented reason (comment / commit / ADR) = accept.
- Types / interfaces wider than any actual use; tests of trivial getters / pass-throughs.
- **Breaking dependency bumps** (manifest diffs only) — a major-version bump with no adapting / migration code.

**Constructive counterfactual — the bar for flagging.** Don't write "could be simpler." Two things, or there's no finding: (a) name the simplest shape that could work, from what callers and tests actually need (*not* the existing body — reading it anchors you); (b) give a rough size / complexity delta. Can't name the simpler shape → drop it.

**The steelman — kills false positives.** Name the concrete case the simple version *breaks on*. Accidental complexity can only cite hypotheticals ("might need it later," "for flexibility"); essential complexity names a **live, reachable** case — a config that genuinely varies, a second adapter that exists, a real concurrency hazard, a contract that demands it. Empty / hypothetical → flag; a live case → drop, it's earning its keep. (Same gate as codebase-health-check lens I — keep in sync.)

### 3. Architecture
- **Wrong layer or tier** — business rules in a controller, IO in a domain module, validation / policy the backend should enforce living on the frontend (clients bypass it), or presentation logic leaking into shared services / libraries.
- New cross-module dependency that bypasses an existing seam; implementation details leaking through the interface; modules grown shallow (interface nearly as wide as the implementation).
- **Duplication the change created or exposed** — a new pattern forking from one already in the tree (reuse it, don't fork), or touched logic now an exact / near-exact twin of logic elsewhere (same retry/backoff, date-parse, auth check copied into a second handler — extract or share, don't leave two copies to drift). Unify only on the Phase 1 gate (same reason, always move together); else it's false DRY — the speculative coupling §2 warns against.
- **God files** — a file taking on sprawling unrelated responsibilities (mixed IO + domain + presentation, many unrelated exports). Judge by *what it does*, not line count — 1000+ lines is a smell to look at, not a verdict; a large cohesive file is fine. `[note]` when this change piles more unrelated responsibility onto an already-mixed file; `[blocker]` only when the growth genuinely entangles unrelated layers and will obstruct the next change. Don't let file size crowd out the bugs and regressions below — those are usually more pressing.
- **Spaghetti growth** — new conditionals / special cases / one-off branches bolted onto unrelated flows. A design problem, not a style nit; the logic likely belongs behind its own abstraction (helper, policy object, state machine).
- **Loose boundaries** — `any` / `unknown` / heavy casts / needless optionals that hide the real shape. Usually the contract should be made explicit, not the caller left to absorb the ambiguity. AI-generated code reaches for these to silence the compiler.
- **Orchestration & atomicity** — independent work serialized for no reason (parallelize), or related writes that can leave state half-applied (make atomic). Flag when the cleaner shape is obvious.

### 4. Codebase conventions
Compare against **neighbouring files in the same directory**, not generic best practices. Read 2–3 siblings first; flag drift from local style (naming, error handling, imports, test layout, comment tone). When a similar feature already exists elsewhere, copy its shape.

- **Below the house SOTA.** That check is *lateral*; this one is *directional*. When the project has both an older and a newer/better way to do a thing, flag a change that reaches for the superseded in-project approach — **even if a neighbour still uses it too.** Matching a neighbour defends consistency, not the laggard when the project's better, more-current pattern is right there to copy. Name the canonical instance (`path:line`) and the gap. (External prior art → §2's reinvention bullet; this is *internal* SOTA — the project already solved it better somewhere.)

### 5. Bugs, edge cases, footguns
Phase 1 walked the callers; flag any not reviewed against the new behaviour, plus:
- **Hallucinated imports / APIs** — for every new `import` / `require`, and every method called on a third-party type, confirm the package / symbol / method exists in the pinned version. AI code frequently references things that don't exist; treat as mechanical, not optional.
- Off-by-one, empty input, null / undefined, unicode, very large inputs
- Concurrency — races, missing locks, ordering assumptions
- Silent error swallowing (`catch {}`, `.catch(() => {})`, unchecked `Result`)
- Resource leaks — unclosed handles, missing cleanup, leaked timers
- Security — injection, unvalidated input, secrets in logs or error messages
- **Committed secrets** — scan *added* lines for private-key headers (`-----BEGIN … PRIVATE KEY-----`), token formats (AWS `AKIA…`, GitHub `ghp_` / `gho_`, Slack `xox…`), and `password` / `secret` / `api_key` / `token` assignments with real-looking literals; flag any newly tracked `.env` / credential file. A real secret is a `[blocker]` — report `file:line` and credential type only, **never the value itself** (reports get pasted around) — and the fix is **rotation, not just removal**: a committed secret is burned even after deletion. Ignore placeholders / env-refs / fixtures. Silent when none.
- Behaviour change with no corresponding test — or a test that wouldn't fail if the behaviour broke (tautological assertions, mocks that return the value under test, snapshots accepted without inspection). A passing test that can't fail is worse than no test.
- **Testing past the interface** — a test that has to change whenever the implementation changes is testing internals, not behaviour (mocked internals, asserted private state); the interface is the test surface — assert observable outcomes through it. **Replace, don't layer:** when this change adds interface-level tests, the implementation-level tests they supersede are waste — flag them for deletion, don't leave both.

### 6. Regressions & contract breaks
What did the change **lose, downgrade, or break for callers**? Read deletions, not just additions.

**Lost / downgraded:** a silently removed code path / CLI flag / config knob / fallback branch; a perf regression (slower hot path, new N+1, dropped index); error messages / logs / telemetry gone vaguer or vanished; previously-handled edge cases no longer covered; tests deleted without a replacement exercising the same behaviour; dropped UX / API affordances (a keyboard shortcut, a response field, a header). **Blind new failure path** (new code only): a *legitimately handled* error path or new external / network call that emits no log / metric / surfaced error, leaving the failure undebuggable in prod — distinct from silent swallowing above; the path is handled, but invisibly. `[note]`.

**Contract breaks** (a shape change that breaks callers, even if nothing was lost): removed / narrowed enum values, status or exit codes; renamed / removed response fields, headers, env vars, config keys without an alias or deprecation path; required params added, or optionals made required; type signatures callers can't satisfy; schema / wire-format changes with no migration story.

**Data & migration safety** (diffs touching migrations / DDL / schema): `[blocker]` for a destructive change (drop / rename of a column or table) with no down-migration or compatibility window; a rename / drop still referenced by code in the same diff; a schema change needing a backfill the diff omits; ordering assumptions that break a zero-downtime deploy.

If a removal or break was deliberate, it should be obvious from the diff or commit message. If not — it's a regression until proven otherwise.

### 7. CI
If CI already passed earlier this session, report that and skip — re-run only if a change since could realistically flip the result (trivial edits don't count).

Discover what the project actually runs, stop at the first that exists: (1) `package.json` scripts / `Makefile` / `justfile` / `Taskfile.yml` / `pyproject.toml` / `Cargo.toml`; (2) CI config (`.github/workflows/`, `.gitlab-ci.yml`, `.circleci/`); (3) language defaults only if nothing else found.

**State each command before running.** Prefer named scripts over steps lifted from CI YAML (those target ephemeral runners and often deploy / publish / need secrets). Skip anything side-effecting (deploy / publish / release / migrate, or needing secrets or live services) or unbounded — report `not run: <reason>` instead. Run lint / typecheck / test / build as they exist; report each pass/fail with the exact command, and on failure a ≤5-line error excerpt.

**A failure only blocks if this change introduced it.** Before blaming the diff, re-run the failing test at the scope's base commit — in a throwaway worktree (`git worktree add --detach <tmpdir> <base_sha>`; `git worktree remove --force <tmpdir>` when done), never a checkout in place. Fails there too → report it as `pre-existing` (a `[note]`, not a blocker for this diff). Skip the base run when the failure is obviously in code this diff added.

### 8. Docs sync
If the change touched a public API signature, a CLI flag / command / subcommand, an env var / config key / feature flag, or a schema / migration / wire format, confirm the user-facing docs (`README.md`, `docs/`, inline help, `--help` output) reflect the new behaviour. Flag any drift. Also flag docs the change added or edited that restate what the code already says (flag lists, config keys, behaviour); the fix is a pointer to the source, not a second copy. Skip for purely internal refactors — only when something a user or caller sees has changed.

## Phase 3 — Synthesize

**First, reconcile coverage.** Confirm every section 1–8 was actually run or explicitly skipped with a stated reason ("no migrations in scope", "no docs-visible change"). A section you never looked at is not an empty section — the whole report's honesty rests on "empty = nothing found, not didn't look." If one was missed, run it now before the verdict.

Then one final sweep with the whole picture. The question only answerable now:

**Does the *shape* of the change still make sense end-to-end — or, knowing what you now know, did this change need to happen at all?**

Force it constructively across the whole change (the whole-change counterfactual): knowing what the callers and tests actually need, what is the simplest thing that could work, and how far is this diff from it? Name that shape from what they need, not from what got written. If the gap is wide and the steelman can't name a live case the simple version breaks on, the distance *is* the finding — the accidental complexity is the whole change, not a line in it.

If the shape is wrong, surface it as the **first** finding in the report — it outranks every other section.

## Output

Single report. First line is the verdict:

```
READY  ✓
```
or
```
NOT READY — <B> blockers, <N> notes
```
`READY` is allowed only with zero blockers. Notes alone don't block.

Then sections in this order, **omitting empty ones** (no "nothing here" filler): Half-finished work · Simplicity · Architecture · Conventions · Bugs / edge cases · Regressions & contract breaks · Docs sync · CI.

Every finding is one line: `[blocker]` or `[note]`, then `path:line — <what>`.
- `[blocker]` = violates the quality bar above, or is a real bug. Must be fixed before shipping.
- `[note]` = everything else worth surfacing; author's call.

```
## Half-finished work
- [blocker] src/auth.ts:42 — old auth path still wired in parallel to the new one
- [note] src/auth.ts:120 — stale comment references removed `validateToken` helper

## Regressions & contract breaks
- [blocker] src/api/users.ts:42 — `?include=profile` query param dropped; old clients silently get partial responses

## CI
- ✓ `pnpm lint`  ·  ✓ `pnpm typecheck`
- ✗ `pnpm test` — 2 failures in auth.test.ts: expected 401, got 500
```

End with the **full fix-list — every `[blocker]`, most load-bearing first.** They must *all* be fixed before this ships; the ordering is the suggested sequence, not a pick-one. If the verdict is `READY ✓`, say so and list any `[note]`s the author would likely want.

**After the report:** record this run's `HEAD` for `since-last` — see [SCOPE.md](SCOPE.md).

When the user asks to act on findings, route out — this skill stays report-only (skill names as on Claude Code; on a harness without them, fix inline):
- Simplicity / Architecture / Conventions → `/simplify`
- Bugs / edge cases / Regressions → `/diff-review --fix`
- Security findings → `/security-review`
- Commented-out / dead code / stale TODOs / stale prose → `/prune-comments-and-docs`

For a Simplicity finding you want *proven* rather than argued, run the `counterfactual-review` workflow — it reimplements the simplest equivalent blind, checks it against the contract, and steelmans the gap before reporting.

## Tone
- Report findings, not your process. Don't hedge — it's a finding or it isn't; drop "might be worth considering."
- Don't soften violations of the bar. A bandaid is a bandaid — call it.
- Don't propose fixes in the report; the user will ask.
