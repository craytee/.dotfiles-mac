---
name: codebase-health-check
disable-model-invocation: true
argument-hint: "[high|xhigh] [path]"
description: Whole-codebase health audit across back end, frontend, and infra → triaged backlog of cleanup opportunities (dead code, god files, drift, design-system/CSS sprawl, infra risk, test quality). Workflow-backed — max-recall lens finders, independent verification, per-repo profile tuning. Reports, does not fix.
---

# Codebase Health Check

Wide-scope audit of codebase health — back end, frontend, and infra. Reports a triaged backlog; does not fix.

**Not a merge gate.** For "is this PR ready to ship," use `/pre-ship-check`. This skill surfaces accumulated rot, structural debt, and cleanup leverage across the whole tree.

The audit itself runs as a workflow (`workflow.js` in this skill's directory): a Profile agent maps the repo, one max-recall finder per lens (sharded by area on large trees), independent verifiers grouped by cited file and packed under a per-level agent budget apply the judgment gates, a gap sweep hunts what the lens partition misses (xhigh, budget permitting), and a synthesis pass merges duplicates and builds the fix-list. On a tree too large for exhaustive single-pass lenses at `high`, the audit is hot-path-weighted and the header says "sampled" — `xhigh` shards for real coverage. The lens definitions, calibration gates, and verdict ladder live in `workflow.js` — the single source of truth. Your job in the main loop: pre-flight, launch, render, persist memory.

## Args

`/codebase-health-check [level] [path]`

- **level** — `high` (default) or `xhigh` (wider caps + lens×area sharding on large trees + gap sweep). Treat `max` as `xhigh`.
- **path** — optional subtree scope for large monorepos or a known focus area. Default: whole repo from the working directory.

On very large trees (tens of thousands of files), a whole-repo run stays cost-bounded but is honest about being a hot-path-weighted sample (the header says so). For exhaustive coverage there, run per-subtree with the path arg — suggest that to the user when the report comes back sampled.

## 1. Pre-flight (main loop)

- `git rev-parse --is-inside-work-tree` — not a git repo is fine (the workflow skips git-dependent steps), but there is then no cross-run memory: run stateless.
- **Load cross-run memory** if in a git repo: `"$(git rev-parse --absolute-git-dir)/claude-health-check-memory.md"` (absolute git dir — correct inside worktrees, never dirties the tree). Parse its three sections (format in §4).
- State the chosen scope and level in one line before launching.
- If the Workflow tool is unavailable (e.g. a non-Claude harness), don't improvise: Read `workflow.js` as text and run its lens definitions yourself, sequentially — one lens per pass over the tree, applying the verdict ladder and calibration gates inline after each — then render the same report with the header stating the run was single-context. The lenses, ladder, and gates in `workflow.js` stay the single source of truth either way.

## 2. Launch

```
Workflow({
  scriptPath: "${CLAUDE_SKILL_DIR}/workflow.js",
  args: {
    level: "<high|xhigh>",
    scopePath: "<path or '.'>",
    priorProfile: "<## Profile section body, or omit>",
    rejected: "<## Rejected section body, or omit>",
    openFindings: [ /* parsed ## Open entries, or omit */ ],
  },
})
```

`${CLAUDE_SKILL_DIR}` is substituted by Claude Code; if it appears literally, use this skill's directory. Pass the memory sections through verbatim — the workflow feeds `rejected` to every verifier (previously-rejected findings get refuted unless the code changed) and re-verifies `openFindings` instead of re-deriving them. Models and effort tiers are pinned inside the script (sonnet finders at medium effort, opus at xhigh only for judgment-heavy verification, opus synthesis — never fable).

## 3. Render the report

The workflow returns structured results; render them, verbatim in content, as:

```
# Codebase Health Check — <scope>
<fileCount from profile> source files audited (<sampled>). <H> high, <M> med, <L> low. <candidates> candidates → <verified> verified → <reported> kept.
Cleared since last run: <n> (<short list of cleared summaries>)     ← only when non-empty
Coverage: <lens name> did not complete / partial                    ← only for non-"ok" lensCoverage entries; never silently drop a lens
```

Then each section in the returned order (already sorted most-pressing-first — don't reorder), **omitting nothing and adding nothing**:

```
## <Lens name> (<count>)
- [high] path:line — <summary>. <cost>. (PLAUSIBLE)(carried)   ← tags only when applicable
```

Then the fix-list — the returned `fixList` is already leverage-ordered (unblockers floated, dependencies resolved):

```
## Fix-list
1. [S] path — <summary> (depends on: <loc>; <note>)
...
Second tier (med): ...
```

`effort: null` entries render as `[?]` with the returned note. If `sections` is empty, say so in one line instead of manufacturing a list. Findings with `verdict: PLAUSIBLE` keep their tag — the reader should know which findings are confirmed-by-evidence vs mechanism-real-trigger-uncertain.

## 4. Persist cross-run memory

Skip when not a git repo. Rewrite `"$(git rev-parse --absolute-git-dir)/claude-health-check-memory.md"`:

````markdown
# Health-check memory

## Profile
<profileMarkdown from the workflow — refreshed each run; lines marked (user) are hand-written tuning and survive refreshes>

## Rejected
<previous Rejected lines, plus one line per rejectedNew entry: `path[:line] — summary — rationale`>

## Open
```json
[ {"file", "line", "lens", "impact", "summary", "cost"} … this run's high+med findings ]
```
````

Rejections accumulate; Open is replaced. If the user later dismisses a reported finding, append it to Rejected with rationale `user dismissed`. Rejected rides into every verifier prompt on every future run, so keep it bounded: when it exceeds ~60 lines, prune — first drop entries whose cited path no longer exists, then the oldest.

**The Profile section is the per-repo tuning surface.** Tell the user (once, on the first run in a repo) that they can hand-edit it — add `(user)` lines like exemplar files for lens E's house-canonical patterns, known-frozen directories to skip, per-lens notes — and every future run picks them up.

## Acting on findings

This skill stays report-only. When the user wants to act, route to the apply-capable tools:

- Dead code / commented-out blocks / stale prose → `/prune-comments-and-docs`
- God files & shallow modules (architecture drift) → split or deepen directly; run `/design-interface` on the resulting module first when its interface is the open question
- Simplicity / boundary cleanups, over-engineering / accidental complexity (lens I) → `/simplify`
- Frontend / design-system sprawl (lens J) → `/simplify` to consolidate values into tokens / a scale and de-duplicate component styles
- Infra / ops (lens K) — no apply skill; fix directly. An exposed secret is rotate-then-remove (deletion alone doesn't un-leak it).

For a high-stakes over-engineering finding you want *proven* before acting, run the `counterfactual-review` workflow — it blind-reimplements the simplest equivalent and verifies it against the contract before the steelman.

That's routing, not fixing.

## Tone

- Report findings, not your process.
- Be specific: every finding gets a path and a one-line description.
- Don't be polite about real problems. A 2000-line god file is a 2000-line god file.
- Don't propose detailed fixes — the user will ask.
- Don't pad the report with low-value findings to look thorough. A short, sharp backlog gets acted on; a long one gets ignored. (The workflow's synthesis already drops nits — don't reintroduce them.)
