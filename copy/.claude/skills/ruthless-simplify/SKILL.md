---
name: ruthless-simplify
disable-model-invocation: true
argument-hint: "[path] [--apply [ids…]] [--until-dry] [--tests]"
description: Ruthless whole-codebase simplification — deletes what nothing uses (including code only tests reach and surface no other process reads), drops single-value knobs, unused deps and compat code for states that no longer exist, collapses duplicated state to one source, shrinks interfaces to their real usage, merges duplicates, collapses edge cases upstream, and replaces over-built mechanisms with counterfactually verified simpler equivalents. Reports by default; --apply lands the survivors in a worktree, tests green after every change, one commit per finding. Workflow-backed; reuses counterfactual-review as the redesign engine.
---

# Ruthless Simplify

Whole-codebase simplification — report by default, `--apply` to land the findings. The burden of proof is reversed: code must justify its existence — an abstraction needs ≥2 real users, a knob ≥2 real values, a branch a reachable input, a hand-rolled mechanism a reason the stdlib/dep version doesn't cover.

**Siblings:** `/codebase-health-check` reports broadly and never fixes; `/simplify` polishes the current diff; `counterfactual-review` proves one mechanism over-built but doesn't fix. This skill is the whole-codebase + apply quadrant, and runs `counterfactual-review` internally as its redesign engine.

The pass runs as a workflow (`workflow.js` in this skill's directory — the single source of truth for lenses, gates, thresholds, and prompts): a Profile agent maps the repo, the evidence lenses hunt in parallel (tool-first: knip/vulture/cargo-machete/… when available), the counterfactual-review child workflow blind-reimplements redesign candidates and proves equivalence, a per-candidate refuter hunts the hidden user (dynamic refs, framework magic, external consumers) — counterfactual findings included, a worth-it gate drops line-golf (a change must remove a *concept* — file, dep, abstraction, param, branch-class, sync-point — or be a large pure deletion; threshold in the script), and a serial apply loop lands survivors safest-first: typecheck + the baseline suite after each, one commit per finding, red → revert. On large trees the lenses shard by area (the Profile agent decides); a run that is still a sample says so in the report header. Whole features that look unused come back as questions for the owner, never applied. Models and effort tiers are pinned in the script (sonnet workers, opus for high-risk refutation and synthesis — never fable; medium effort for profile and hunt, xhigh for refutation).

## Args

`/ruthless-simplify [path] [--apply [ids…]] [--until-dry] [--tests]`

- **path** — subtree scope; default whole repo.
- **--apply** — land the confirmed findings. Without it the run is report-only. Ignored (forced back to report-only) when not a git repo, the baseline suite is red, or no test command exists (the workflow enforces the last one too — no gate, no apply).
- **--apply id1 id2 …** — apply findings from the previous run's `## Open` memory by id, skipping the hunt entirely (only Profile runs, then Apply). Bare `--apply` after a report-only run in the same conversation also means "land what was just reported" — pass the whole Open list. Stale findings (the tree moved) self-skip with a re-run note.
- **--until-dry** — with `--apply`: repeated hunt→verify→apply rounds, stopping after a round that lands nothing (cap in workflow.js). Default is one round.
- **--tests** — also run the test-weight lens (duplicate, can't-fail and superseded tests). Off by default: a green suite after deleting a test proves nothing, so these rest on the refuter alone.

## 1. Pre-flight (main loop)

- `git rev-parse --is-inside-work-tree` — not a git repo → report-only, say so.
- **With `--apply` only** — baseline must be green: find the full-suite command (non-watch form), run it yourself before launching, and pass that exact command as `testCmd` — the apply agents gate on it verbatim, so the command you verified green is the command that gates every commit. Red baseline → offer to fix first or run report-only; never launch apply on red. No test command found → report-only.
- **With `--apply` only** — worktree: unless already inside a session-owned worktree, `EnterWorktree` first — apply agents commit into the session cwd.
- **With `--apply` only** — clean tree: `git status --porcelain` must be empty in the cwd the workflow will run in. Apply agents hard-reset a dirty tree between findings (`git reset --hard && git clean -fd`), so uncommitted work there is lost. Dirty → tell the user to commit or stash; never launch.
- **Load memory** if in a git repo: `"$(git rev-parse --absolute-git-dir)/claude-ruthless-simplify-memory.md"` — pass its `## Rejected` section body as `rejected`. For an id-targeted `--apply`, parse the `## Open` JSON block, filter to the requested ids (all of them for a bare apply-from-report), and pass the entries as `applyOnly`; unknown ids → tell the user, don't guess.
- State scope, mode and the hunter count in one line before launching: one agent per lens (10, or 11 with `--tests`) per shard, plus refuters, the counterfactual child and synthesis. With `--until-dry` or a sharded tree, warn that the run is large before launching.

## 2. Launch

```
Workflow({
  scriptPath: "${CLAUDE_SKILL_DIR}/workflow.js",
  args: {
    scopePath: "<path or '.'>",
    apply: <true only with --apply; omit otherwise>,
    applyOnly: [<parsed ## Open entries for an id-targeted apply; omit otherwise>],
    rounds: <4 with --until-dry, else 1>,
    tests: <true only with --tests; omit otherwise>,
    testCmd: "<--apply only: the exact suite command verified green in pre-flight>",
    rejected: "<## Rejected body, or omit>",
    contextNotes: "<one line of project context worth passing every agent, or omit>",
  },
})
```

`${CLAUDE_SKILL_DIR}` is substituted by Claude Code; if it appears literally, use this skill's directory. If the Workflow tool is unavailable, don't improvise a different method: Read `workflow.js` and run its lenses and gates yourself sequentially — hunt, refute, worth-it gate, then apply one finding at a time with the suite green between commits.

## 3. Render the report

Render the returned `report` verbatim in content. Then, in apply mode, one line pointing at the worktree branch and commit count: the user reviews commits before merging — never merge for them.

## 4. Persist memory

Skip when not a git repo. Rewrite the memory file:

````markdown
# Ruthless-simplify memory

## Rejected
<previous lines, plus one per refuted finding: `path:line — unit — liveEvidence`>

## Open
```json
<the returned `open` array, verbatim — confirmed findings not yet landed, winnerCode included>
```
````

Rejected accumulates; Open is **replaced** every run (landed and dismissed findings drop out). Also append findings the user dismisses after reading the report to Rejected (`user dismissed: <reason>`) and remove them from Open. Questions (whole features that look unused) are never stored in Open; when the user answers that a feature is still used, append it to Rejected (`still used: <feature path>`) so it isn't asked again. Rejected rides into every future finder prompt, so keep it bounded: past ~60 lines drop entries whose path no longer exists, then the oldest. The refuted section doubles as a map of non-obvious load-bearing code — worth keeping accurate.

## After

- After a report-only run, offer `--apply <ids>` for the findings the user wants landed — it applies straight from Open memory, no re-hunt.
- If an apply round landed changes and `--until-dry` wasn't set, offer one re-run — simplifications expose more simplifications.
- Failed applies whose test failure smells like a hidden user: suggest pinning it with a test, not retrying the deletion.
- A finding whose simpler shape moves a seam routes to `/design-interface` first; comment/doc rot to `/prune-comments-and-docs`.

## Tone

- Report what stopped existing, not your process.
- Concepts removed is the metric; never brag about line counts on golfed code.
- A refuted candidate is a result, not a failure — say what turned out to be load-bearing and why.
- Don't pad: a lean codebase producing an empty report is the good ending.
