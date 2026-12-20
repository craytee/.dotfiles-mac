# Scope resolution

Mechanics for the three scopes in [SKILL.md](SKILL.md). The invariant across all three: **never let the scope collapse to an empty diff and then emit READY.** Green on zero reviewed files is a bug, not a pass.

## Precondition
`git rev-parse HEAD` must succeed. If it fails (not a git repo, or a repo with no commits yet), say so in one line and stop. Everything below assumes a resolvable `HEAD`.

## session
Files this conversation touched. Default mid-session. If that set can't be determined (fresh invocation, post-compaction, edits made outside Claude), say so and fall back to `pr`. Don't use `git status --porcelain` as a proxy — uncommitted state isn't the same as what the conversation touched.

## pr
Changes since the merge base. Default on a checked-out feature branch with no in-session edits. Detect the base via `gh pr view --json baseRefName -q .baseRefName`, falling back to `main` / `master`. Resolve the merge base into a variable — never let it collapse to an empty diff:

```
base_sha=$(git merge-base HEAD <base> 2>/dev/null)
```

If `base_sha` is empty (no common ancestor — shallow clone or wrong base), STOP and report "could not resolve PR scope: no merge-base with `<base>`"; suggest `git fetch --unshallow` if the clone is shallow. Never emit READY. Otherwise diff `git diff "$base_sha"..HEAD`; if *that* is empty, report "no changes in scope" and stop.

## since-last
Diff since the previous `/pre-ship-check`. Read the SHA from `"$(git rev-parse --absolute-git-dir)/claude-last-pre-ship-check"` — the absolute git dir, so the marker is correct (and per-worktree) inside a worktree, where `.git` is a file, not a directory. If absent, fall back to `pr`. Before trusting the SHA, confirm it's still reachable: `git merge-base --is-ancestor <sha> HEAD`. On any non-zero exit (rebased, squashed, amended, branch switched, or pruned), discard the marker and fall back to `pr`, noting "last-check SHA no longer an ancestor of HEAD; using pr scope." Otherwise `git diff <sha>..HEAD`.

## Untracked files
Every scope also includes untracked files that belong to the change: `git ls-files --others --exclude-standard`, each rendered as an all-added diff with `git diff --no-index -- /dev/null <file>` (stateless — never `git add -N`). Skip binaries, lockfiles, and generated files. The check often runs before the commit — a brand-new file is as shippable as an edit.

## Dismissed findings
File: `"$(git rev-parse --absolute-git-dir)/claude-pre-ship-dismissed.md"` (same git-dir placement as the marker: per-worktree, never dirties the tree). When the user dismisses a reported finding, append one line: `path :: short-slug — one-line rationale`. On later runs, a finding matching an entry stays out of the report unless the cited code has materially changed since. File absent → nothing dismissed; run normally.

## After the report
Write the current `HEAD` SHA to `"$(git rev-parse --absolute-git-dir)/claude-last-pre-ship-check"` so the next `since-last` starts here. (Absolute git dir, so the marker lands correctly inside a worktree, where `.git` is a file.)
