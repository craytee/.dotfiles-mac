# Finder angles and verifier ladder

Each finder gets the scope block plus the text of its assigned angle(s),
verbatim. Correctness finders review ONLY through their angle's lens; the
cleanup finder covers every cleanup lens, prioritizing the highest-cost
issues across them.

## Correctness angles

### Angle A — line-by-line diff scan

Read every hunk in the diff, line by line. Then Read the enclosing function for
each hunk — bugs in unchanged lines of a touched function are in scope (the
change re-exposes or fails to fix them). For every line ask: what input, state,
timing, or platform makes this line wrong? Look for inverted/wrong conditions,
off-by-one, null/undefined deref, missing `await`, falsy-zero checks,
wrong-variable copy-paste, error swallowed in catch, unescaped regex metachars.

### Angle B — removed-behavior auditor

For every line the diff DELETES or replaces, name the invariant or behavior it
enforced, then search the new code for where that invariant is re-established.
If you can't find it, that's a candidate: a removed guard, a dropped error
path, a narrowed validation, a deleted test that was covering a real case.

### Angle C — cross-file tracer

The full walk — callers, twins, fan-out completeness — is defined in
[../pre-ship-check/TWINS.md](../pre-ship-check/TWINS.md). Read that file and
ship its three sweep sections verbatim as this angle's text; the finder
applies them to each symbol the diff changes.

### Angle D — language-pitfall specialist (max only)

Scan for the classic pitfalls of the diff's language/framework — for example:
JS falsy-zero, `==` coercion, closure-captured loop var; Python mutable default
args, late-binding closures; Go nil-map write, range-var capture; SQL injection;
timezone/DST drift; float equality. Flag any instance the diff introduces.

### Angle E — wrapper/proxy correctness (max only)

When the change adds or modifies a type that wraps another (cache, proxy,
decorator, adapter): check that every method routes to the wrapped instance and
not back through a registry/session/global — e.g. a caching provider holding a
`delegate` field that resolves IDs via `session.get(...)` instead of
`delegate.get(...)` will re-enter the cache or recurse. Also check that the
wrapper forwards all the methods the callers actually use.

## Cleanup lenses (one finder covers all five)

Cleanup, altitude, and conventions candidates use the same
`file`/`line`/`summary` shape; in `failure_scenario`, state the concrete cost
(what is duplicated, wasted, harder to maintain, or which instruction-file rule
is broken) instead of a crash. Correctness bugs always outrank cleanup, altitude,
and conventions findings when the output cap forces a cut.

**Counterfactual sketch** (feeds the Simplification and Altitude lenses).
Before opening the diff hunks, the cleanup finder states the change's intent
in one sentence (from the scope block) and sketches (≤10 lines, pseudocode
fine) the minimal implementation that would satisfy it given the existing
call sites — reading call sites is fine; reading the shipped implementation
first anchors the sketch on it. Simplification and Altitude candidates are
the delta: whatever the diff has that the sketch doesn't need must earn its
place. The sketch itself never appears in the report.

### Reuse

Flag new code that re-implements something the codebase already has — Grep
shared/utility modules and files adjacent to the change, and name the existing
helper to call instead.

### Simplification

Flag unnecessary complexity the diff adds: redundant or derivable state,
copy-paste with slight variation, deep nesting, dead code left behind — and
the six accidental-complexity tells (name the tell in the summary when one
applies). Canonical home of the taxonomy — the copies in pre-ship-check §2,
codebase-health-check lenses I/E, and the counterfactual-review workflow's
`TELL_DEFS` must stay in sync with this list:

- **speculative-generality** — strategy / plugin / registry / abstraction
  built for cases that don't exist yet (rule of three: abstract on the 3rd
  real instance, not the 1st).
- **premature-config** — a flag / option / env var / strategy param with
  exactly one value in the whole tree and no concrete second value coming.
- **indirection-theater** — a layer / wrapper / manager / handler that adds a
  hop but makes no decision; deletion test: pure pass-through.
- **pattern-cargo-cult** — Observer / Visitor / event-bus / Repository / CQRS
  where a direct call would do; the pattern name is the only justification.
- **over-defensive** — validating already-validated data, try/catch around
  infallible code, handling cases that cannot occur given the call sites.
- **hand-rolled-stdlib** — bespoke polling / debounce / retry / deep-clone /
  state-machine / async-pool / LRU where an installed dep or stdlib already
  does it.

Emission gate for this lens and Altitude: name the simpler form that does the
same job, derived from what callers and tests need, not from the body — no
named simpler shape, no finding.

### Efficiency

Flag wasted work the diff introduces: redundant computation or repeated I/O,
independent operations run sequentially, blocking work added to startup or
hot paths. Also flag long-lived objects built from closures or captured
environments — they keep the entire enclosing scope alive for the object's
lifetime (a memory leak when that scope holds large values); prefer a
class/struct that copies only the fields it needs. Name the cheaper
alternative.

### Altitude

Check that each change is implemented at the right depth, not as a fragile
bandaid — the architecture-level lens. Two tests decide most candidates:

- **Deletion test** — imagine deleting a module or layer the diff introduces,
  including one grafted onto an existing module: if complexity vanishes it
  was a pass-through; if it reappears across N callers it earned its keep.
- **Adapter rule** — one adapter means a hypothetical seam, two a real one;
  don't introduce a seam that nothing actually varies across.
- **Test surface** — callers and tests cross the same seam; a change that
  makes tests reach past the interface (mocking internals, asserting private
  state) means the module is the wrong shape.

Also check every module the diff adds or reshapes for: **shallow module**
(interface nearly as complex as the implementation), **information leakage**
(one design decision reflected in multiple modules), **temporal
decomposition** (structure follows execution order instead of information
hiding), **special-general mixture** (special cases layered on shared
infrastructure — prefer generalizing the underlying mechanism over adding
special cases).

Also run net-complexity accounting on the diff as a whole: concepts added
(types, abstractions, layers, deps, config knobs) minus concepts removed.
A net increase is fine when the intent warrants it; flag when the net is out
of proportion to the one-sentence intent from the counterfactual sketch.

### Conventions (CLAUDE.md / AGENTS.md)

Find the instruction files that govern the changed code: the user-level
~/.claude/CLAUDE.md and the files it imports with `@path`, the repo-root
CLAUDE.md or AGENTS.md, plus any CLAUDE.md, CLAUDE.local.md or AGENTS.md in
a directory that is an ancestor of a changed file (a directory's file only
applies to files at or below it). Read each one that exists, then check the diff for clear violations of the rules they state.

Only flag a violation when you can quote the exact rule and the exact line
that breaks it — no style preferences, no vague "spirit of the doc"
inferences. In the finding, name the file path and quote the rule so the
report can cite it. If no instruction file applies, return nothing for this angle.

## Verdict ladder (give to every verifier verbatim)

- **CONFIRMED** — can name the inputs/state that trigger it and the wrong
  output or crash. Quote the line.
- **PLAUSIBLE** — mechanism is real, trigger is uncertain (timing, env,
  config). State what would confirm it.
- **REFUTED** — factually wrong (code doesn't say that) or guarded elsewhere.
  Quote the line that proves it.

## Recall calibration (give to every verifier verbatim)

**PLAUSIBLE by default** — do not refute a candidate for being "speculative" or
"depends on runtime state" when the state is realistic: concurrency races,
nil/undefined on a rare-but-reachable path (error handler, cold cache, missing
optional field), falsy-zero treated as missing, off-by-one on a boundary the
code does not exclude, retry storms / partial failures, regex/allowlist that
lost an anchor. These are PLAUSIBLE.

**REFUTED** only when constructible from the code: factually wrong (quote the
actual line); provably impossible (type/constant/invariant — show it); already
handled in this diff (cite the guard); or pure style with no observable effect.
