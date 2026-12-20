# diff-review eval — planted-bugs fixture

Recall benchmark for `/diff-review`. `fixture/base/` is the clean state;
`fixture/changed/` overlays 8 planted defects (see
[expected-findings.md](expected-findings.md)). Score = planted defects
reported / 8, plus a false-positive count.

## Run

```sh
evals=~/.claude/skills/diff-review/evals   # this directory
tmp=$(mktemp -d)
cp "$evals"/fixture/base/*.py "$tmp"
git -C "$tmp" init -q && git -C "$tmp" add -A &&
  git -C "$tmp" -c user.name=eval -c user.email=eval@local commit -qm base
cp "$evals"/fixture/changed/*.py "$tmp"
```

Then in a **fresh** Claude Code session with cwd `$tmp` (fresh matters — a
session that has seen this eval's files will pattern-match instead of
reviewing):

```
/diff-review medium
```

Compare the report against [expected-findings.md](expected-findings.md).

## Scoring

Append one line per run to `scores.md` here (create on first run):
`date · level · hits/8 · false positives · notes`. Items in
expected-findings.md's "Known noise" section count as bonus hits, never as
false positives.

Targets: `medium` ≥ 6/8 with ≤ 2 false positives; `max` 8/8. A skill edit
that drops recall below the previous run at the same level is a regression —
investigate before shipping the edit.

For automated benchmarking at scale (description tuning, A/B version
comparison, pass rates), use the official skill-creator plugin:
`/plugin install skill-creator@claude-plugins-official`.
