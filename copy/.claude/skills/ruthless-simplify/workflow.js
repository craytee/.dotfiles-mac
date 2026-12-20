export const meta = {
  name: 'ruthless-simplify',
  description: 'Ruthless codebase simplification: tool-evidenced deletion lenses + counterfactual redesign, adversarial refutation, a worth-it gate, then serial apply — tests green after every change, one commit per finding.',
  phases: [
    { title: 'Profile',    detail: 'map languages, test/typecheck commands, generated paths, dead-code tools, external API surface' },
    { title: 'Hunt',       detail: 'evidence lenses sweep the scope — tool output and call-site counts, not vibes; counterfactual-review child runs alongside' },
    { title: 'Verify',     detail: 'per-candidate refuter hunts the hidden user: dynamic refs, framework magic, external contract' },
    { title: 'Apply',      detail: 'serial, safest-first; typecheck + tests after each; one commit per finding; red → revert' },
    { title: 'Synthesize', detail: 'render applied / refuted / skipped; concepts removed, not lines golfed' },
  ],
}

// ---- args ----
// args may arrive JSON-encoded rather than as an object; silently falling back to {}
// would turn a scoped/report-only run into an unscoped apply run with no memory.
const parsedArgs = typeof args === 'string' ? (() => { try { return JSON.parse(args) } catch { return null } })() : args
const A = (parsedArgs && typeof parsedArgs === 'object') ? parsedArgs : {}
const scopePath = A.scopePath || '.'
// findings from a previous run's ## Open memory — apply them directly, no hunt
const applyOnly = Array.isArray(A.applyOnly) ? A.applyOnly : []
// report-only unless the caller explicitly opts into apply
let apply = A.apply === true || applyOnly.length > 0
const rounds = Math.max(1, Math.min(4, A.rounds || 1))
const rejected = A.rejected || ''
const contextNotes = A.contextNotes || ''

const CTX = `CONTEXT. Scope: the subtree \`${scopePath}\` (exclude generated / vendored / lockfile / snapshot paths). ${contextNotes}
This skill is RUTHLESS but evidence-driven: every claim cites tool output or path:line; no finding without a concrete named fix. Hard constraints for every agent: no tmux commands, no pkill/killall/unscoped kill, no daemon or service restarts, no interactive/watch modes (test and build commands must run to completion and exit), no background load.`

const tests = A.tests === true

// ask: findings are questions for the owner, never verified or applied; round 1 only.
// optIn: runs only when its arg is set.
const ALL_LENSES = [
  { key: 'dead-code', desc: 'exports, files, symbols, and branches nothing references. TOOL-FIRST: if the profile lists a dead-code tool (knip / ts-prune / depcheck / vulture / cargo-machete / deadcode / …), run it (non-interactive) and start from its output; otherwise rg each export for external references. Evidence = the tool line or the zero-hit search. References from tests do not count: code only tests reach is dead, and the plan deletes those tests with it.' },
  { key: 'unused-deps', desc: 'dependencies never imported; two deps covering the same job (pick one); a dep kept for one trivial call the stdlib already provides. Compare the manifest against actual imports.' },
  { key: 'single-value-config', desc: 'flags / options / env vars / strategy params with exactly one value across the whole tree and no concrete second value coming. Fix: inline the only value and delete the knob and its plumbing.' },
  { key: 'duplication', desc: 'near-identical functions / components / pipelines that should be one. Name the single general shape and cite every call site that migrates. Two-plus copies of nontrivial logic is a candidate; do NOT merge superficial lookalikes with diverging futures.' },
  { key: 'interface-width', desc: 'interfaces wider than their usage: params every caller passes identically, options keys nothing sets, sync/async or singular/plural twins with one side unused, wrappers re-exposing another API 1:1, error types with variants no caller handles differently, errors wrapped or converted several times on the way up. Measure at REAL call sites and cite them; narrowing the interface is the fix — implementation shrinks for free.' },
  { key: 'edge-case-debt', desc: "guards for states unreachable from any call site; re-validation of already-parsed data; handling for errors that cannot occur; the same edge case defended at N sites instead of excluded once upstream. The fix names the upstream invariant (parse-don't-validate, make illegal states unrepresentable), not just the deleted guard — a plan that deletes a guard MUST include its invariant step, in that order." },
  { key: 'sync-points', desc: 'the same fact stored in two places and kept in step by hand: a field computable from other fields, a cache with no measured need, a flag that mirrors another value, a second component holding a copy of state it re-syncs from the owner, one value written to two files or tables. Evidence = both write sites and the code that keeps them in step. Fix: keep one source and derive the rest (action derive-state); the plan names the single owner and every read site that switches to it.' },
  { key: 'cross-boundary', desc: "dead surface across a process or language boundary, which per-language tools cannot see: fields serialized to another process or language that the receiver never reads, messages or commands with no sender or no handler, CLI flags and subcommands no script / unit / keybind / doc passes, config keys the code never reads (or reads with nothing setting them), env vars read nowhere, units / scripts / keybinds invoking binaries or paths that no longer exist. Work from the profile's boundaries list. Evidence = the producer side AND the zero-hit search on every consumer side, including dynamic access (string-keyed lookups, jq paths, QML/JS property access). Anything on the external surface is high risk." },
  { key: 'compat-debt', desc: "code kept for a past state of the world: fallbacks for old config or file formats, one-time migrations, version or platform detection below what the repo supports today (use the profile's supported versions and hosts), aliases for renamed flags / keys / commands, shims for old clients or old protocol versions. Evidence = what is supported today and why the old case can no longer occur. If old-format data could still exist on disk or on another host that cannot be checked from here, say so in the plan and set risk high." },
  { key: 'test-weight', optIn: 'tests', desc: 'tests that cost more than they protect: duplicates asserting the same behaviour through the same path, tests that cannot fail (asserting a mock\'s own return value, a snapshot of a constant), tests of trivial pass-throughs, fixtures and helpers far larger than the code under test, implementation-level tests fully superseded by interface-level tests of the same behaviour. Evidence = for each deleted test, the other test asserting the same behaviour, or why it cannot fail. Never delete the only test of a live behaviour. Risk is at least med: a green suite after deleting tests proves nothing.' },
  { key: 'unused-features', ask: true, desc: 'whole features, tools, or components that look unused: no in-repo caller or wiring beyond their own entry point, and little or no git activity in the last year (`git log -1 --format=%cs -- <path>`). Static analysis cannot tell whether the owner still uses them, so these are QUESTIONS for the owner, never applied. Per candidate: path = the feature root, unit = its name, evidence = size (files, LOC), last commit date, and the wiring checked; plan = what else would go with it. Skip anything the profile lists on the external surface as actively consumed.' },
]
const LENSES = ALL_LENSES.filter(l => !l.optIn || (l.optIn === 'tests' && tests))

const CONCEPTS = ['file', 'module', 'dependency', 'abstraction', 'param-or-option', 'branch-class', 'sync-point', 'pattern', 'test']
const RISKS = ['low', 'med', 'high']
const ACTIONS = ['delete', 'inline-value', 'narrow-interface', 'merge-duplicates', 'replace-with-stdlib', 'replace-with-dep', 'drop-dep', 'strengthen-invariant', 'derive-state']
// maps a counterfactual-review tell to the action + removed concept it implies
const TELL_MAP = {
  'speculative-generality': ['delete', 'abstraction'],
  'premature-config': ['inline-value', 'param-or-option'],
  'indirection-theater': ['delete', 'abstraction'],
  'pattern-cargo-cult': ['delete', 'pattern'],
  'over-defensive': ['delete', 'branch-class'],
  'hand-rolled-stdlib': ['replace-with-stdlib', 'abstraction'],
}

const MAX_SHARDS = 3
const EXHAUSTIVE_FILES_PER_PASS = 2000

// ---- schemas ----
const PROFILE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['languages', 'testCmd', 'typecheckCmd', 'generatedPaths', 'deadCodeTools', 'externalSurface', 'boundaries', 'supported', 'fileCount', 'areas', 'shardRecommended', 'summary'],
  properties: {
    languages: { type: 'array', items: { type: 'string' } },
    testCmd: { type: 'string', description: 'full-suite command that runs to completion and exits (CI/non-watch form); "" if none exists' },
    typecheckCmd: { type: 'string', description: 'typecheck/lint command, or ""' },
    generatedPaths: { type: 'array', items: { type: 'string' }, description: 'generated / vendored / lockfile / snapshot paths — never simplification targets' },
    deadCodeTools: { type: 'array', items: { type: 'string' }, description: 'dead-code/dep tools actually runnable here (binary present or npx-able), with the exact invocation' },
    externalSurface: { type: 'string', description: 'what outside this repo consumes: published package entry points, service API routes, CLI commands, plugin hooks — or "none". Deletion candidates on this surface are high-risk.' },
    boundaries: { type: 'string', description: 'every place data or control crosses a process or language line, each with both sides\' paths: wire protocols and the types serialized over them, native↔QML/JS, binaries invoked from scripts / units / keybinds, config files and env vars read by code — or "none"' },
    supported: { type: 'string', description: 'minimum supported toolchain / runtime / dependency versions and the platforms or hosts the repo targets, with where each is declared' },
    fileCount: { type: 'integer', description: 'source files in scope (git ls-files count, excluding generated paths)' },
    areas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'paths'], properties: { name: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } } } }, description: 'the tree divided into shardable areas by path (packages, layers, apps); [] when one pass covers it' },
    shardRecommended: { type: 'boolean', description: 'true when the tree is too large for one exhaustive lens pass' },
    summary: { type: 'string', description: 'two sentences of orientation for other agents' },
  },
}
const CAND_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['candidates'],
  properties: {
    candidates: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['id', 'lens', 'path', 'line', 'lineEnd', 'unit', 'action', 'plan', 'evidence', 'removedConcepts', 'estLocDelta', 'risk'],
      properties: {
        id: { type: 'string' },
        lens: { type: 'string', enum: LENSES.map(l => l.key) },
        path: { type: 'string' },
        line: { type: 'integer', description: 'first line of the unit' },
        lineEnd: { type: 'integer', description: 'last line of the unit; line..lineEnd is the range candidates are merged on across lenses' },
        unit: { type: 'string', description: 'the export / function / dep / knob / file being simplified' },
        action: { type: 'string', enum: ACTIONS },
        plan: { type: 'string', description: 'concrete steps an apply agent can execute without re-deriving the analysis' },
        evidence: { type: 'array', items: { type: 'string' }, description: 'tool output lines and path:line cites; empty evidence = not a finding' },
        removedConcepts: { type: 'array', items: { type: 'string', enum: CONCEPTS }, description: 'what stops existing — the worth-it currency; lines alone do not qualify' },
        estLocDelta: { type: 'integer', description: 'negative = net lines removed' },
        risk: { type: 'string', enum: RISKS, description: 'high if on the external surface, touching >5 files, or behaviour-adjacent' },
      },
    }},
  },
}
const VERDICT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['id', 'refuted', 'liveEvidence', 'applyNotes'],
  properties: {
    id: { type: 'string' },
    refuted: { type: 'boolean', description: 'true = a hidden user / live case exists; the candidate dies' },
    liveEvidence: { type: 'string', description: 'if refuted: the concrete reference/case (path:line or mechanism); else ""' },
    applyNotes: { type: 'string', description: 'if confirmed: traps the apply agent must not step on (re-export chains, doc references, test fixtures to update)' },
  },
}
const APPLY_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['id', 'status', 'commit', 'checks', 'notes'],
  properties: {
    id: { type: 'string' },
    status: { type: 'string', enum: ['applied', 'failed', 'skipped'] },
    commit: { type: 'string', description: 'short SHA of the commit, or ""' },
    checks: { type: 'string', description: 'which commands ran and their result, e.g. "typecheck ok; 214 tests green"' },
    notes: { type: 'string' },
  },
}

// ---- prompts ----
const profilePrompt = () => `${CTX}

Profile this repo for a simplification pass. Read the manifest(s), CI config, CLAUDE.md/AGENTS.md/README. Determine: languages; the full-suite test command in a form that RUNS TO COMPLETION AND EXITS (never watch mode — add the CI flag if needed); the typecheck/lint command; generated/vendored paths; which dead-code / unused-dep tools are actually runnable here (check the binary or devDependency exists — give the exact invocation); the EXTERNAL SURFACE: everything consumed from outside the repo (published entry points, service routes, CLI commands, plugin hooks) where "unreferenced in-repo" does NOT mean dead; the BOUNDARIES where data or control crosses a process or language line inside the repo; the SUPPORTED versions and platforms/hosts; the source fileCount (git ls-files, minus generated paths); and areas — divide the tree into up to ${MAX_SHARDS} shardable areas by path (packages, layers, apps) with shardRecommended: true when the tree is too large for one exhaustive lens pass (roughly >${EXHAUSTIVE_FILES_PER_PASS} files), else areas: [] and shardRecommended: false.`

const findPrompt = (lens, profile, round, handled, area) => `${CTX}

REPO PROFILE: ${profile.summary} Languages: ${profile.languages.join(', ')}. Generated (never targets): ${profile.generatedPaths.join(', ') || 'none listed'}. External surface: ${profile.externalSurface}. Boundaries: ${profile.boundaries}. Supported: ${profile.supported}. Runnable tools: ${profile.deadCodeTools.join(' | ') || 'none — grep-based evidence only'}.
${area ? `\nYOUR AREA — restrict the sweep to ONLY these paths (cross-references may be read, but findings must live here): ${area.paths.join(', ')} (${area.name})\n` : ''}
You are ONE finder in a ruthless-simplify pass (round ${round}). Hunt through a SINGLE lens — the burden of proof is on the code to justify existing.

YOUR LENS — ${lens.key}: ${lens.desc}

For each candidate: set lens to exactly "${lens.key}"; cite evidence (tool output or path:line — a candidate with empty evidence is not a finding); name the enclosing unit and its exact line range (line..lineEnd); pick the action; write a plan concrete enough that an apply agent needs no re-analysis; list removedConcepts (${CONCEPTS.join(' / ')}) — what stops EXISTING, not what gets shorter — estimate the LOC delta, and set risk (high if it touches the external surface, >5 files, or is behaviour-adjacent). Be a skeptic: an appropriately lean area returns candidates: [] — a valid, valued result. Do not pad. id like "${lens.key}-1".
${handled.length ? `\nALREADY HANDLED THIS RUN (do not re-emit): ${handled.slice(0, 40).join('; ')}` : ''}${rejected ? `\nPREVIOUSLY REJECTED (do not re-emit unless the cited code has since changed):\n${rejected}` : ''}`

const refutePrompt = (c, profile) => `${CTX}

You are the false-positive GATE for one simplification candidate. Your job is to REFUTE it: find the hidden user or live case that makes it wrong. STATIC ANALYSIS ONLY — read/grep/fd/jq and provably inert commands (--help, man); run nothing else, edit nothing.

CANDIDATE: ${JSON.stringify({ ...c, winnerCode: undefined })}
EXTERNAL SURFACE: ${profile.externalSurface}
BOUNDARIES: ${profile.boundaries}
SUPPORTED: ${profile.supported}
${c.lens === 'counterfactual' ? '\nThis candidate was already proven behaviourally equivalent by a counterfactual review — do NOT re-litigate equivalence; your ONLY job is the hidden-consumer hunt below.\n' : ''}
Hunt specifically for what grep-by-name misses:
- dynamic references: string-built imports, reflection, DI containers, registry/config-driven dispatch, serialization hooks
- framework magic: file-based routing, naming conventions, auto-discovery, lifecycle hooks
- the external surface: consumers outside this repo (published API, service clients, CLI users, templates, docs that are contract)
- for merge-duplicates: real divergence between the copies, or diverging owners/futures
- for strengthen-invariant / edge-case deletions: an input path that DOES reach the guarded state
- for drop-dep / replace-with-stdlib: a capability of the dep the plan's replacement lacks
- for sync-points / derive-state: a real reason for the second copy — a measured hot path, a value that must be frozen at a point in time, or copies owned by different processes (then it is a protocol, judge it as one)
- for cross-boundary: a reader on the other side that grep-by-name misses (string-keyed or dynamic access, jq paths, templates), or a consumer outside the repo
- for compat-debt: a concrete store, host, or client that can still hold or send the old shape
- for test-weight: a behaviour that only this test asserts — then it is not a duplicate, and deleting it is refuted

A vibe ("might be needed", "less robust") is NOT a refutation — name the concrete reference or reachable case, or confirm. If confirmed, fill applyNotes with the traps the apply agent must handle. id="${c.id}".`

const applyPrompt = (f, profile, testCmd) => `${CTX}

Apply ONE verified simplification. The working directory is a dedicated worktree; apply agents run serially, one at a time.

FINDING: ${JSON.stringify(f)}

Steps:
0. The tree must be clean before you start: run \`git status --porcelain\`. If it is dirty, a previous agent died mid-change — run \`git reset --hard HEAD && git clean -fd\`, then proceed.
1. Execute the plan. If the cited code no longer matches the plan (the tree has moved since this finding was produced), status "skipped" with note "stale — re-run the hunt". Stay within the plan's scope — no drive-by refactors, no touching generated paths (${profile.generatedPaths.join(', ') || 'none'}). Follow applyNotes.${f.lens === 'test-weight' || f.removedConcepts?.includes('test') ? ' A green suite after deleting a test proves nothing about coverage; delete exactly the tests the plan names and nothing more.' : ''}${f.winnerCode ? (f.rung === 'c' ? ' winnerCode holds a candidate whose equivalence was only STRUCTURALLY argued, never executed — treat it as a sketch to re-derive and independently verify, not code to adopt.' : ' A verified equivalent implementation is provided in winnerCode — adapt it to house style (names, imports, comment density) rather than pasting blind.') : ''}
2. Verify: ${profile.typecheckCmd ? `\`${profile.typecheckCmd}\`` : 'typecheck if available'}, then the baseline suite command VERBATIM: \`${testCmd}\` — to completion.
3. Green → commit ONLY this change: \`git add <each specific path>\` (never -A). The commit subject is \`simplify(${f.lens}): <what stopped existing>\` — write it via \`git commit -F -\` with a heredoc, or single-quote it; NEVER interpolate finding-derived text inside double quotes (backticks/$() in a unit name would shell-expand). Report the short SHA in commit.
4. Red or blocked → \`git reset --hard HEAD && git clean -fd\`, status "failed", and put the failing output's gist in notes — that failure is information (often the hidden user the refuter missed).

Do not chase pre-existing unrelated failures; if the suite is red before your change (after step 0's cleanup), status "skipped" with a note. id="${f.id}".`

// ---- run ----
log(`Scope: ${scopePath} · ${applyOnly.length ? `apply-only (${applyOnly.length} stored findings)` : apply ? 'apply' : 'report-only'} · rounds<=${rounds} · lenses: ${LENSES.map(l => l.key).join(', ')}`)
phase('Profile')
const profile = await agent(profilePrompt(), { label: 'profile', phase: 'Profile', agentType: 'Explore', model: 'sonnet', effort: 'medium', schema: PROFILE_SCHEMA }).catch(() => null)
if (!profile) return { error: 'Profile agent returned no result — nothing to hunt against. Re-run.' }

// the apply gate uses the SAME command the main loop verified green pre-flight (A.testCmd);
// profile.testCmd is only a fallback, and no command at all means no gate → report-only
const testCmd = A.testCmd || profile.testCmd || ''
if (apply && !testCmd) {
  log('No test command available — no green gate is possible; forcing report-only.')
  apply = false
}

const shards = profile.shardRecommended && Array.isArray(profile.areas) && profile.areas.length > 1
  ? profile.areas.slice(0, MAX_SHARDS)
  : [null]
const filesPerPass = profile.fileCount ? Math.ceil(profile.fileCount / shards.length) : 0
const coverage = shards[0]
  ? `sharded across ${shards.length} areas${filesPerPass > EXHAUSTIVE_FILES_PER_PASS ? ', still sampled — run per-subtree with the path arg for exhaustive coverage' : ''}`
  : filesPerPass > EXHAUSTIVE_FILES_PER_PASS ? 'sampled, hot-path-weighted — run per-subtree with the path arg for exhaustive coverage' : 'exhaustive'

// Candidates merge on overlapping line ranges within a file — unit names are
// free text and never match across lenses. `handled` spans rounds so a unit
// is hunted once per run.
const overlaps = (a, b) => a.path === b.path && a.line <= b.lineEnd && b.line <= a.lineEnd
// questions name feature roots: a dir or its entry file are the same feature
const under = (p, root) => p === root || p.startsWith(root.replace(/\/+$/, '') + '/')
const related = (a, b) => under(a, b) || under(b, a)
const handled = []
const handledLine = h => `${h.path}:${h.line}-${h.lineEnd} ${h.unit}`
const allConfirmed = [], allRefuted = [], allCouldNotVerify = [], allDroppedWorth = [], allApplied = [], questions = []
const askLens = new Set(LENSES.filter(l => l.ask).map(l => l.key))
let cfDropped = [], cfOutOfScope = [], cfCouldNotVerify = []

// strengthen-invariant lands before anything else — a deletion it enables must not precede it
const rank = { low: 0, med: 1, high: 2 }
const pri = f => f.action === 'strengthen-invariant' ? 0 : 1
const sortQueue = arr => arr.slice().sort((a, b) => (pri(a) - pri(b)) || (rank[a.risk] - rank[b.risk]) || (a.estLocDelta - b.estLocDelta))
async function runApply(queue, tag) {
  let landed = 0
  for (const f of queue) {
    const r = await agent(applyPrompt(f, profile, testCmd), { label: `apply:${f.id}:${tag}`, phase: 'Apply', model: 'sonnet', effort: 'high', schema: APPLY_SCHEMA }).catch(() => null)
    allApplied.push({ finding: f, result: r || { id: f.id, status: 'failed', commit: '', checks: '', notes: 'apply agent died — next agent cleans the tree (applyPrompt step 0)' } })
    if (r && r.status === 'applied') landed++
  }
  return landed
}

if (applyOnly.length) {
  // stored findings were already refuted in the run that produced them — straight to Apply
  phase('Apply')
  const landed = await runApply(sortQueue(applyOnly), 'stored')
  log(`Apply (stored): ${landed}/${applyOnly.length} landed`)
} else {
  for (let round = 1; round <= rounds; round++) {
    phase('Hunt')
    // round 1 only: counterfactual-review child (blind reimplement + equivalence + steelman)
    // runs concurrently with the lens sweep; its confirmed findings carry verified replacement
    // code and are refuted below like any other candidate
    const cfPromise = round === 1
      ? workflow('counterfactual-review', { mode: 'path', target: scopePath, context: `${profile.summary} External surface: ${profile.externalSurface}. Generated (never targets): ${profile.generatedPaths.join(', ') || 'none'}. ${contextNotes}${rejected ? ` Previously rejected findings (do not re-flag unless the code changed): ${rejected}` : ''}` }).catch(() => null)
      : Promise.resolve(null)

    const found = await parallel(LENSES.filter(l => round === 1 || !l.ask).flatMap(l => shards.map(s => () =>
      agent(findPrompt(l, profile, round, handled.map(handledLine), s), { label: `hunt:${l.key}${s ? ':' + s.name : ''}:r${round}`, phase: 'Hunt', agentType: 'Explore', model: 'sonnet', effort: 'medium', schema: CAND_SCHEMA }).catch(() => null)
    )))
    const all = found.filter(Boolean).flatMap(r => r.candidates || [])
    for (const q of all.filter(c => askLens.has(c.lens))) {
      if (q.evidence && q.evidence.length && !questions.some(k => related(k.path, q.path))) questions.push(q)
    }
    const raw = all.filter(c => !askLens.has(c.lens))
    // same unit from several lenses this round → one candidate carrying the union
    // of evidence and the converging ids; a unit handled in an earlier round → skip
    const fresh = []
    for (const c of raw) {
      if (!c.evidence || !c.evidence.length || !c.plan) continue
      if (!(c.lineEnd >= c.line)) c.lineEnd = c.line
      const dup = fresh.find(k => overlaps(k, c))
      if (dup) {
        dup.convergedWith.push(c.id)
        dup.evidence = [...new Set([...dup.evidence, ...c.evidence])]
        continue
      }
      if (handled.some(h => overlaps(h, c))) continue
      handled.push({ path: c.path, line: c.line, lineEnd: c.lineEnd, unit: c.unit })
      fresh.push({ ...c, convergedWith: [] })
    }
    // worth-it gate: a change must remove a concept, or be a large pure deletion — never code golf
    const worthy = fresh.filter(c => (c.removedConcepts && c.removedConcepts.length) || c.estLocDelta <= -30)
    allDroppedWorth.push(...fresh.filter(c => !worthy.includes(c)))
    log(`Hunt r${round}: ${raw.length} raw → ${fresh.length} evidenced → ${worthy.length} past the worth-it gate`)

    const cf = await cfPromise
    let cfItems = []
    if (cf) {
      cfDropped = cf.dropped || []
      cfOutOfScope = cf.outOfScope || []
      cfCouldNotVerify = cf.couldNotVerify || []
      let cfMerged = 0
      cfItems = (cf.confirmed || []).map((f, i) => {
        const [action] = TELL_MAP[(f.tells || [])[0]] || ['delete']
        const concepts = [...new Set((f.tells || []).map(t => (TELL_MAP[t] || ['delete', 'abstraction'])[1]))]
        return {
          id: `cf-${i + 1}`, lens: 'counterfactual', path: f.path, line: f.line, lineEnd: f.lineEnd >= f.line ? f.lineEnd : f.line, unit: f.unit,
          action, plan: f.namedSimplerShape, evidence: [`equivalence rung ${f.rung}: ${f.corpusSummary || 'suite/structural'}`],
          removedConcepts: concepts.length ? concepts : ['abstraction'],
          estLocDelta: (f.winner ? f.winner.loc : 0) - (f.shippedApproxLoc || 0),
          risk: f.rung === 'c' ? 'high' : (f.rung === 'b' && (f.coverageGaps || []).length ? 'med' : 'low'),
          rung: f.rung, applyNotes: (f.coverageGaps || []).join('; '), winnerCode: f.winner ? f.winner.code : '', convergedWith: [],
        }
      }).filter(c => {
        // a lens candidate on the same unit keeps its concrete plan and gains the
        // verified replacement code; a cf item removes a concept by construction,
        // so one overlapping only a below-worth-it lens candidate still proceeds
        const w = worthy.find(k => overlaps(k, c))
        if (w) {
          w.convergedWith.push(c.id)
          w.evidence = [...w.evidence, ...c.evidence]
          if (!w.winnerCode) { w.winnerCode = c.winnerCode; w.rung = c.rung; w.applyNotes = [w.applyNotes, c.applyNotes].filter(Boolean).join('; ') }
          cfMerged++
          return false
        }
        handled.push({ path: c.path, line: c.line, lineEnd: c.lineEnd, unit: c.unit })
        return true
      })
      log(`Redesign: ${cfItems.length} counterfactually verified replacements joined the verify queue${cfMerged ? `, ${cfMerged} merged into lens candidates on the same unit` : ''}`)
    }

    phase('Verify')
    const toJudge = [...worthy, ...cfItems]
    const judged = toJudge.length ? await pipeline(
      toJudge,
      c => agent(refutePrompt(c, profile), { label: `refute:${c.id}:r${round}`, phase: 'Verify', agentType: 'Explore', model: c.risk === 'high' ? 'opus' : 'sonnet', effort: 'xhigh', schema: VERDICT_SCHEMA })
        .then(v => ({ c, v })).catch(() => ({ c, v: null })),
    ) : []
    const confirmed = judged.filter(x => x.v && !x.v.refuted).map(x => ({ ...x.c, applyNotes: [x.c.applyNotes, x.v.applyNotes].filter(Boolean).join('; ') }))
    allRefuted.push(...judged.filter(x => x.v && x.v.refuted).map(x => ({ ...x.c, liveEvidence: x.v.liveEvidence })))
    allCouldNotVerify.push(...judged.filter(x => !x.v).map(x => x.c))
    allConfirmed.push(...confirmed)
    log(`Verify r${round}: ${confirmed.length} confirmed · ${judged.filter(x => x.v && x.v.refuted).length} refuted · ${judged.filter(x => !x.v).length} could-not-verify`)

    if (!apply) break
    phase('Apply')
    const appliedThisRound = await runApply(sortQueue(confirmed), `r${round}`)
    log(`Apply r${round}: ${appliedThisRound}/${confirmed.length} landed`)
    if (!appliedThisRound) break
  }
}

phase('Synthesize')
const ok = allApplied.filter(a => a.result.status === 'applied')
const bad = allApplied.filter(a => a.result.status !== 'applied')
const slim = c => ({ ...c, winnerCode: undefined })
// findings still actionable next run: everything confirmed but not landed
const appliedIds = new Set(ok.map(a => a.finding.id))
const open = (applyOnly.length ? applyOnly : allConfirmed).filter(c => !appliedIds.has(c.id))
const touched = apply ? ok.map(a => a.finding) : allConfirmed
const questionsOut = questions.map(q => ({ unit: q.unit, path: q.path, evidence: q.evidence, plan: q.plan, findingsInside: touched.filter(c => under(c.path, q.path) || under(q.path, c.path)).map(c => c.id) }))
const report = await agent(
  `${CTX}

You are the synthesis lead for a ruthless-simplify pass. The results below are already adversarially verified${apply ? ' and applied commit-by-commit' : ''} — trust them; sharpen wording, invent nothing. Candidates are already merged by unit: a non-empty convergedWith lists the other lenses' ids that landed on the same unit — say so in the row, do not render them as separate rows. Terse house voice.

=== ${apply ? 'APPLIED (one commit each, suite green after each)' : 'CONFIRMED (report-only run — nothing applied)'} ===
${JSON.stringify(apply ? ok.map(a => ({ ...slim(a.finding), commit: a.result.commit, checks: a.result.checks })) : allConfirmed.map(slim), null, 2)}

=== FAILED / SKIPPED APPLIES (revert happened; the failure is information) ===
${JSON.stringify(bad.map(a => ({ id: a.finding.id, unit: a.finding.unit, path: a.finding.path, status: a.result.status, notes: a.result.notes })), null, 2)}

=== REFUTED (a hidden user or live case was named — these document non-obvious load-bearing code) ===
${JSON.stringify(allRefuted.map(c => ({ unit: c.unit, path: c.path, line: c.line, lens: c.lens, liveEvidence: c.liveEvidence })), null, 2)}

=== COULD NOT VERIFY (an agent died: parent refuters and counterfactual-child stages; evidenced candidates left unjudged — never drop silently) ===
${JSON.stringify(allCouldNotVerify.map(c => ({ unit: c.unit, path: c.path, line: c.line, lens: c.lens })).concat(cfCouldNotVerify), null, 2)}

=== OUT OF SCOPE FOR BLIND REIMPLEMENTATION (counterfactual child — decisions, not failures: too-large = over its LOC cap, never attempted; flag-only = too entangled; abstain = contract too sparse; no-finding-* = reimplementation tried and not equivalent or did not compile; each carries the tell and the finder's named simpler shape) ===
${JSON.stringify(cfOutOfScope, null, 2)}

=== BELOW THE WORTH-IT GATE (evidenced but no concept removed and small; listed for audit) ===
${JSON.stringify(allDroppedWorth.map(c => ({ unit: c.unit, path: c.path, estLocDelta: c.estLocDelta })), null, 2)}

=== COUNTERFACTUAL CHILD: LOAD-BEARING (steelman named a live case; each doubles as a missing-test report) ===
${JSON.stringify(cfDropped, null, 2)}

=== QUESTIONS FOR THE OWNER (whole features that look unused; never verified or applied) ===
${JSON.stringify(questionsOut, null, 2)}

Produce:
# Ruthless Simplify — ${scopePath}
<one line: X applied (net ~N LOC, concepts removed by kind) · Y failed · Z refuted · W could-not-verify · O out-of-scope · V below worth-it · Q questions · coverage: ${coverage}${tests ? '' : ' · test-weight lens off (--tests)'}>
## ${apply ? 'Applied' : 'Confirmed'}
  | unit | action | concepts removed | LOC Δ | ${apply ? 'commit | checks' : 'risk | plan'} | — grouped by lens, biggest concept-wins first.${apply ? '' : ' State that each finding can be landed with /ruthless-simplify --apply <ids>.'}
## Failed applies — each: unit — why (verbatim gist) — whether it smells like a hidden user.
## Refuted — each: unit — the live evidence. One line each; this section is the map of non-obvious load-bearing code.
## Could not verify (agent died) — one line each: unit — which stage died; re-run to judge.
## Out of scope (counterfactual) — one line each: unit (path:line-lineEnd, ~LOC) — why, from the outcome — the tell and the finder's simpler shape. For too-large, end with the route: \`counterfactual-review mechanism <path:symbol>\` on the smallest sub-unit carrying the tell, or /design-interface when the mechanism's interface is the open question.
## Load-bearing (counterfactual) — each: unit — the live case — the missing test that should pin it.
## Questions for you — each: feature (path) — size and last commit — what else would go with it (plan) — ask whether it is still used. When findingsInside is non-empty, say those ${apply ? 'applied' : 'confirmed'} findings already remove part of it. These are never applied.
End with next steps: review the commits, then merge; re-run for another round if this one landed changes (until dry); route any finding whose simpler shape moves a seam to /design-interface first. Omit any empty section.`,
  { label: 'synthesize', phase: 'Synthesize', model: 'opus', effort: 'high' })

return {
  scope: scopePath,
  apply,
  counts: {
    confirmed: allConfirmed.length,
    applied: ok.length,
    failed: bad.length,
    refuted: allRefuted.length,
    couldNotVerify: allCouldNotVerify.length + cfCouldNotVerify.length,
    outOfScope: cfOutOfScope.length,
    belowWorthIt: allDroppedWorth.length,
    questions: questions.length,
  },
  questions: questionsOut,
  refuted: allRefuted.map(c => ({ unit: c.unit, path: c.path, line: c.line, liveEvidence: c.liveEvidence })),
  // persisted by the skill as ## Open (winnerCode included — needed to apply cf findings later)
  open,
  report,
}
