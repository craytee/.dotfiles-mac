export const meta = {
  name: 'counterfactual-review',
  description: 'Flag accidental complexity, reimplement the simplest equivalent blind ×3, prove equivalence on the strongest rung the code allows, then gate every survivor through an adversarial steelman. Reports, does not fix.',
  phases: [
    { title: 'Flag',        detail: 'cheap parallel finders sweep scope for looks-good-but-complex mechanisms' },
    { title: 'Contract',    detail: "derive each candidate's behavioural contract from call sites + tests ONLY, never the body" },
    { title: 'Reimplement', detail: 'blind ×3 (minimal / stdlib-only / boring) from the contract alone' },
    { title: 'Equivalence', detail: 'prove original≡candidate on the strongest available rung (differential / suite+property / structural)' },
    { title: 'Steelman',    detail: 'adversary must name a live divergent case; empty → confirm, live case → drop' },
    { title: 'Churn',       detail: 'diff scope only: did working code get reshaped into something different-but-not-better?' },
    { title: 'Synthesize',  detail: 'render confirmed findings: delta, undefendable case, rung, action, confidence' },
  ],
}

const LANG_PATH = '~/.claude/skills/design-interface/LANGUAGE.md'

// ---- scope ----
function parseScope(a) {
  if (!a) return { mode: 'diff', target: '', range: '', context: '' }
  if (typeof a === 'object') return { mode: a.mode || 'diff', target: a.target || '', range: a.range || '', context: a.context || '' }
  const s = String(a).trim()
  if (s.startsWith('mechanism ')) return { mode: 'mechanism', target: s.slice(10).trim(), range: '', context: '' }
  if (s.startsWith('path ')) return { mode: 'path', target: s.slice(5).trim(), range: '', context: '' }
  if (s.startsWith('diff')) return { mode: 'diff', target: '', range: s.slice(4).replace(/^[:\s]+/, '').trim(), context: '' }
  if (s.includes(':')) return { mode: 'mechanism', target: s, range: '', context: '' }
  return { mode: 'path', target: s, range: '', context: '' }
}
const scope = parseScope(args)
const scopeLine =
  scope.mode === 'mechanism' ? `mechanism ${scope.target}` :
  scope.mode === 'path' ? `path ${scope.target}` :
  `diff${scope.range ? ' ' + scope.range : ' (since merge-base)'}`
const scopeBrief = scope.mode === 'path'
  ? `the subtree \`${scope.target}\`. Enumerate and sweep it (git ls-files / fd / rg); exclude generated / vendored / lockfile / snapshot files.`
  : `the CHANGED code only. Confirm \`git rev-parse HEAD\` succeeds. Resolve the base: \`base=$(gh pr view --json baseRefName -q .baseRefName 2>/dev/null || echo main)\`; \`base_sha=$(git merge-base HEAD "$base")\` — if empty, STOP (no merge-base). ${scope.range ? `Use the range \`${scope.range}\` verbatim.` : 'Diff `"$base_sha"..HEAD`.'} Look only at the ENCLOSING UNITS of changed hunks.`

const CTX = `CONTEXT. ${scope.context || 'No project context supplied — detect the primary languages, the build/test tooling, and which paths are generated / vendored / lockfile / snapshot (exclude those as judge targets) by reading CLAUDE.md / AGENTS.md / README / the manifest before judging.'} This is a REPORT-ONLY review: never edit the repo; any code you run goes in $TMPDIR. Hard constraints for every agent: no tmux commands, no pkill/killall/unscoped kill, no daemon or service restarts, no background processes or load, no watch modes — anything you run must run to completion in the foreground and exit.`

const VOCAB = `ARCHITECTURE VOCABULARY (use verbatim; defined in ${LANG_PATH}): module / interface / implementation / adapter / depth / seam (not "boundary") / leverage / locality. The DELETION TEST: remove the module — if complexity vanishes it was a pass-through, if it reappears across N callers it earned its keep. The ADAPTER RULE: one adapter means a hypothetical seam, two means a real one. ESSENTIAL complexity is inherent to the problem; ACCIDENTAL complexity is what the solution piled on top — this review hunts ONLY the accidental kind.`

// must stay in sync with the tells list in ~/.claude/skills/diff-review/ANGLES.md (Simplification lens)
const TELL_DEFS = [
  { key: 'speculative-generality', desc: "strategy / plugin / registry / abstraction built for cases that don't exist yet (rule of three: abstract on the 3rd real instance, not the 1st)." },
  { key: 'premature-config', desc: 'a flag / option / env var / strategy param with exactly one value in the whole tree and no concrete second value coming.' },
  { key: 'indirection-theater', desc: 'a layer / wrapper / manager / handler that adds a hop but makes no decision; deletion test: pure pass-through.' },
  { key: 'pattern-cargo-cult', desc: 'Observer / Visitor / event-bus / Repository / CQRS where a direct call would do; the pattern name is the only justification.' },
  { key: 'over-defensive', desc: 'validating already-validated data, try/catch around infallible code, handling cases that cannot occur given the call sites.' },
  { key: 'hand-rolled-stdlib', desc: 'bespoke polling / debounce / retry / deep-clone / state-machine / async-pool / LRU where an installed dep or stdlib already does it.' },
]
const TELLS = TELL_DEFS.map(t => `- ${t.key}: ${t.desc}`).join('\n')
// Blind reimplementation only works on units one agent can hold whole. Larger
// mechanisms are reported as too-large and routed to a mechanism-mode re-run on
// a sub-unit, without spending a contract agent on them.
const MAX_UNIT_LOC = 150
const MAX_COLLABORATORS = 3
const FRAMINGS = [
  { key: 'minimal', desc: 'fewest lines, fewest concepts.' },
  { key: 'stdlib-only', desc: 'lean on the platform/stdlib; introduce no new abstraction or dependency.' },
  { key: 'boring', desc: 'the most conventional form a senior dev writes first.' },
]

// ---- schemas ----
const SUSPECT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['suspects'],
  properties: {
    suspects: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['id', 'unit', 'path', 'line', 'lineEnd', 'tell', 'why', 'namedSimplerShape', 'roughDelta', 'contractSources'],
      properties: {
        id: { type: 'string' },
        unit: { type: 'string', description: 'the enclosing function or small type — scope of everything downstream; never a module or subsystem' },
        path: { type: 'string' },
        line: { type: 'integer', description: 'first line of the unit' },
        lineEnd: { type: 'integer', description: 'last line of the unit; line..lineEnd is the range suspects are merged on' },
        tell: { type: 'string', enum: ['speculative-generality', 'premature-config', 'indirection-theater', 'pattern-cargo-cult', 'over-defensive', 'hand-rolled-stdlib'] },
        why: { type: 'string', description: 'one sentence: the concrete signal that makes this accidental, not essential' },
        namedSimplerShape: { type: 'string', description: 'concrete simpler shape, derived from caller/test needs NOT the body. No shape → do not emit.' },
        roughDelta: { type: 'string', description: 'approx LOC + concept delta, e.g. "60 LOC custom class → ~12 LOC stdlib"' },
        contractSources: {
          type: 'object', additionalProperties: false, required: ['callSites', 'tests'],
          properties: {
            callSites: { type: 'array', items: { type: 'string' }, description: 'path:line of each real caller' },
            tests: { type: 'array', items: { type: 'string' }, description: 'path:line of each test/example exercising it' },
          },
        },
      },
    }},
  },
}
const CONTRACT_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['id', 'unit', 'interface', 'invariants', 'errorModes', 'observableExamples', 'completeness', 'effectProfile', 'degrade'],
  properties: {
    id: { type: 'string' },
    unit: { type: 'string' },
    interface: { type: 'string', description: 'signature + types + ordering/perf a caller must know — NOT the body' },
    invariants: { type: 'array', items: { type: 'string' } },
    errorModes: { type: 'array', items: { type: 'string' }, description: 'every error class callers/tests rely on' },
    observableExamples: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['input', 'expected'],
      properties: { input: { type: 'string' }, expected: { type: 'string', description: 'returned value OR thrown error class' } },
    }, description: 'input→observable pairs lifted from tests/call sites; the seed corpus for rung (a)' },
    completeness: { type: 'string', enum: ['tests+callsites', 'callsites-only', 'sparse'] },
    effectProfile: { type: 'string', enum: ['pure', 'effectful-runnable', 'io-nonrunnable'], description: 'routes the equivalence rung' },
    nonrunnableReason: { type: 'string', description: 'iff io-nonrunnable: which effect (network/disk/service/clock/random) blocks blind execution; else ""' },
    degrade: { type: 'string', enum: ['none', 'flag-only', 'abstain'] },
  },
}
const CANDIDATE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['id', 'framing', 'code', 'loc', 'conceptCount', 'newDeps', 'satisfiesShape'],
  properties: {
    id: { type: 'string' },
    framing: { type: 'string', enum: ['minimal', 'stdlib-only', 'boring'] },
    code: { type: 'string' },
    loc: { type: 'integer' },
    conceptCount: { type: 'integer', description: 'new types + abstractions + deps introduced; target fewer than the original' },
    newDeps: { type: 'array', items: { type: 'string' } },
    satisfiesShape: { type: 'boolean', description: 'compiles / type-checks / matches the interface signature' },
    note: { type: 'string' },
  },
}
const EQUIVALENCE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['id', 'framing', 'equivalent', 'rung', 'method', 'corpusSummary', 'coverageGaps'],
  properties: {
    id: { type: 'string' },
    framing: { type: 'string', enum: ['minimal', 'stdlib-only', 'boring'] },
    equivalent: { type: 'boolean' },
    rung: { type: 'string', enum: ['a', 'b', 'c'] },
    method: { type: 'string', description: 'a: corpus + harness; b: which suite + properties; c: the structural argument' },
    corpusSummary: { type: 'string', description: 'rung a: corpus size + classes exercised; else "n/a"' },
    coverageGaps: { type: 'array', items: { type: 'string' }, description: 'rung b: branches no test exercised — a deliverable, not a swallowed caveat' },
    divergence: { type: 'string', description: 'if not equivalent: the input/condition where they differ; else ""' },
  },
}
const STEELMAN_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['id', 'verdict', 'caseKind', 'namedCase', 'missingTest'],
  properties: {
    id: { type: 'string' },
    verdict: { type: 'string', enum: ['confirm', 'drop'], description: 'confirm = accidental, finding stands; drop = load-bearing' },
    caseKind: { type: 'string', enum: ['none', 'hypothetical', 'live'], description: 'live → drop; none/hypothetical → confirm' },
    namedCase: { type: 'string', description: 'live: the concrete input/condition where original≠candidate; else ""' },
    missingTest: { type: 'string', description: 'live → the test that should pin it; else the rung-(b) gap worth covering, or ""' },
  },
}
const CHURN_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['findings'],
  properties: {
    findings: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['path', 'line', 'what', 'beforeShape', 'afterShape', 'whyNotBetter'],
      properties: {
        path: { type: 'string' }, line: { type: 'integer' }, what: { type: 'string' },
        beforeShape: { type: 'string' }, afterShape: { type: 'string' }, whyNotBetter: { type: 'string' },
      },
    }},
  },
}

// ---- prompt builders ----
const flagPrompt = (t) => `${CTX}\n\n${VOCAB}\n\nYou are ONE finder in a counterfactual-review. Hunt for accidental complexity through a SINGLE lens. Read/grep the in-scope code before claiming anything; cite exact path:line.\n\nSCOPE: ${scopeBrief}\n\nYOUR TELL — ${t.key}: ${t.desc}\n\nFor each suspect: identify its enclosing UNIT — a single function or small type of at most ${MAX_UNIT_LOC} LOC with at most ${MAX_COLLABORATORS} collaborators, never a module, subsystem, or "the whole diff" (a bigger unit cannot be blind-reimplemented; when the mechanism is bigger, flag the smallest sub-unit that carries the tell, or omit it); its exact line range (line..lineEnd); the call sites and tests that pin its observable behaviour (the contract sources); and — REQUIRED — NAME the simplest shape that could work, derived from what callers/tests need, NOT from the body. A suspect with no named simpler shape is NOT a finding — do not emit it. Give a rough delta (LOC + concepts). Be a skeptic: if the area is appropriately simple, return suspects: [] — a valid, valued result. Do not pad. id like "${t.key}-1".`

const seedPrompt = (target) => `${CTX}\n\n${VOCAB}\n\nThe user suspects ONE mechanism is over-engineered: ${target} (file:symbol). Read it plus its call sites and tests. Decide whether a strictly simpler shape exists that callers/tests would never notice the loss of. Apply ALL the tells:\n${TELLS}\n\nIf yes: emit exactly one suspect — enclosing unit with its exact line range (line..lineEnd), contract sources (call sites + tests), the NAMED simplest shape (from caller/test needs, not the body), rough delta, and the closest tell. A unit over ${MAX_UNIT_LOC} LOC cannot be blind-reimplemented and is reported as too large — prefer the smallest sub-unit that carries the tell. If the mechanism is appropriately simple OR you cannot name a concretely simpler shape, return suspects: [] — a valid result. id like "seed-1".`

const contractPrompt = (s) => `${CTX}\n\n${VOCAB}\n\nDerive the BEHAVIOURAL CONTRACT of this unit — STRICTLY from its call sites and tests, NOT its implementation body. Reading the body would anchor the blind reimplementations that follow; do not summarise the body.\n\nUNIT: ${s.unit}  (${s.path}:${s.line}, ~${s.approxLoc} LOC)\nCONTRACT SOURCES — call sites: ${(s.contractSources.callSites || []).join(', ') || '(none cited — find them)'}; tests: ${(s.contractSources.tests || []).join(', ') || '(none cited — find them)'}\n\nOpen ONLY those call sites and tests (plus the interface signature). Produce: interface (signature + types + ordering/perf a caller must know), invariants, every error mode callers/tests rely on, and observable input→expected examples lifted from the tests/call sites. Set completeness and effectProfile (if io-nonrunnable, name the blocking effect in nonrunnableReason). Then set degrade: 'flag-only' if the unit has more than ${MAX_COLLABORATORS} collaborators (too entangled to counterfactually verify); 'abstain' if completeness is 'sparse' and property tests cannot enrich it; else 'none'. id="${s.id}".`

const reimplPrompt = (c, fr) => `You are writing the SIMPLEST implementation that satisfies a contract. You are BLIND BY DESIGN: you have NOT seen — and must NOT open or grep for — the original implementation. Work only from this contract.\n\n=== CONTRACT ===\nUNIT: ${c.unit}\nINTERFACE: ${c.interface}\nINVARIANTS: ${(c.invariants || []).join(' | ')}\nERROR MODES: ${(c.errorModes || []).join(' | ')}\nEXAMPLES: ${JSON.stringify(c.observableExamples || [])}\n=== END ===\n\nFRAMING — ${fr.key}: ${fr.desc}\n\nWrite the implementation. Target fewer concepts (types + abstractions + deps) than a typical over-built version. Set satisfiesShape true ONLY if it would compile / type-check and matches the interface signature. Report loc, conceptCount, newDeps. Your code IS the deliverable. id="${c.id}".`

const equivPrompt = (c, cand, s) => `${CTX}\n\nProve whether a CANDIDATE implementation is behaviourally equivalent to the ORIGINAL, on the strongest rung the code allows. Equivalence is always "over what we exercised" — record the rung honestly; do NOT fabricate a stronger rung than you ran.\n\nORIGINAL: ${s.path} (unit ${c.unit}) — read it.\nCONTRACT EXAMPLES: ${JSON.stringify(c.observableExamples || [])}\nEFFECT PROFILE: ${c.effectProfile}\n\nCANDIDATE (${cand.framing}):\n\n${cand.code}\n\nRUNGS — use the strongest available, DOWNGRADE only as effects force it:\n(a) DIFFERENTIAL [effectProfile=pure]: build a corpus biased to boundaries + adversarial inputs + the contract examples (hundreds–thousands of inputs); run BOTH original and candidate via Bash in $TMPDIR; assert identical returned value AND identical thrown error class on every input. Report corpus size + classes exercised. Proof within the sample.\n(b) SUITE+PROPERTIES [effectful-runnable]: swap the candidate in (temp copy / extract the unit), run the EXISTING suite + contract-derived property tests. All green ⇔ equivalent. List every branch NO test exercised as a coverageGap (a deliverable, not a swallowed caveat). Where an effect seam exists, inject a fake and run the suite — lift (c)→(b) rather than arguing structurally.\n(c) STRUCTURAL [io-nonrunnable]: reasoned argument only, no execution — the WEAKEST rung, evidence not proof; prefer arguing against a documented platform/SDK spec.\n\nWrite only to $TMPDIR, never the repo. Set equivalent, rung, method, corpusSummary, coverageGaps, divergence. id="${c.id}".`

const steelmanPrompt = (c, w, s) => `${CTX}\n\n${VOCAB}\n\nYou are the false-positive GATE. A reviewer claims the ORIGINAL unit is accidental complexity and this CANDIDATE is a strictly simpler equivalent. Argue the simple version is WRONG: name a CONCRETE input / condition / environment where ORIGINAL and CANDIDATE diverge — a real case, not a vibe ("less robust" is not a case).\n\nORIGINAL: ${s.path} (unit ${c.unit}) — read it and its call sites.\nCANDIDATE (${w.framing}, ${w.loc} LOC):\n\n${w.code}\n\nDecide by LIVE-case count, per the adapter rule (one adapter = hypothetical seam, two = real):\n- caseKind 'none' or 'hypothetical' ("might need it later", "for flexibility", one imagined future adapter) → the seam isn't real → ACCIDENTAL → verdict 'confirm'.\n- caseKind 'live' (a real input class, error path, concurrency/locale/overflow condition, a config that genuinely varies, a second adapter that ALREADY exists, a contract that demands it) → real seam → LOAD-BEARING → verdict 'drop', and record the case as a missingTest.\n${c.effectProfile === 'io-nonrunnable' ? 'This finding was only structurally checked (rung c) — RAISE your bar: confirm only if the steelman is STILL empty.' : ''}\nverdict 'confirm' requires caseKind in {none, hypothetical}. id="${c.id}".`

const churnPrompt = () => `${CTX}\n\nDIFF-SCOPE churn check. Did this diff reshape WORKING code into a different-but-not-better shape? Resolve the base as a finder would, then use \`git show <base>:<path>\` to compare before/after. Flag: renames for taste, restructures with no behaviour or clarity win, gratuitous reformatting that pollutes git blame. The test: did this change need to happen, and is the new shape ACTUALLY better — or just different? This is DISTINCT from a real refactor that DELETES complexity (that is good, not churn). For each: path:line, the before→after shape, and why it is not better. If none, return findings: []. Be a skeptic; do not invent churn.`

// ---- pack helpers ----
const packConfirmed = (f) => ({ unit: f.contract.unit, path: f.suspect.path, line: f.suspect.line, lineEnd: f.suspect.lineEnd, tells: f.suspect.tells, namedSimplerShape: f.suspect.namedSimplerShape, roughDelta: f.suspect.roughDelta, shippedApproxLoc: f.suspect.approxLoc, winner: { framing: f.winner.framing, loc: f.winner.loc, concepts: f.winner.conceptCount, newDeps: f.winner.newDeps, code: f.winner.code }, rung: f.equivalence.rung, corpusSummary: f.equivalence.corpusSummary, coverageGaps: f.equivalence.coverageGaps, completeness: f.contract.completeness, steelman: f.steel })
const packDropped = (f) => ({ unit: f.contract.unit, path: f.suspect.path, line: f.suspect.line, liveCase: f.steel && f.steel.namedCase, missingTest: f.steel && f.steel.missingTest })
const packCNV = (f) => ({ unit: f.contract ? f.contract.unit : f.suspect.unit, path: f.suspect.path, line: f.suspect.line, lineEnd: f.suspect.lineEnd, approxLoc: f.suspect.approxLoc, outcome: f.outcome, tells: f.suspect.tells, namedSimplerShape: f.suspect.namedSimplerShape, effectProfile: f.contract ? f.contract.effectProfile : null, nonrunnableReason: f.contract ? f.contract.nonrunnableReason : '' })
// Outcomes that are decisions or results, not failures: the unit was too large
// or entangled to blind-reimplement, the contract was too sparse, or a
// reimplementation was tried and was not equivalent. Agent deaths are the only
// true could-not-verify.
const OUT_OF_SCOPE = ['too-large', 'flag-only', 'abstain', 'no-finding-not-simplifiable', 'no-finding-not-equivalent']

// ---- per-candidate core (Contract → Reimplement → Equivalence → Steelman), scoped to one unit ----
// A dead agent is an `agent-died-*` outcome, never a substantive verdict —
// "not simplifiable" must mean a reimplementer looked and failed.
async function perCandidate(contract, suspect) {
  if (!contract) return { suspect, outcome: 'agent-died-contract' }
  if (contract.degrade === 'flag-only') return { suspect, contract, outcome: 'flag-only' }
  if (contract.degrade === 'abstain') return { suspect, contract, outcome: 'abstain' }

  const cands = (await parallel(FRAMINGS.map(fr => () =>
    agent(reimplPrompt(contract, fr), { label: `reimpl:${suspect.id}:${fr.key}`, phase: 'Reimplement', model: 'sonnet', effort: 'medium', schema: CANDIDATE_SCHEMA }).catch(() => null)
  ))).filter(Boolean)
  if (!cands.length) return { suspect, contract, outcome: 'agent-died-reimplement' }
  const valid = cands.filter(c => c.satisfiesShape)
  if (!valid.length) return { suspect, contract, outcome: 'no-finding-not-simplifiable' }

  const checked = (await parallel(valid.map(c => () =>
    agent(equivPrompt(contract, c, suspect), { label: `equiv:${suspect.id}:${c.framing}`, phase: 'Equivalence', model: 'sonnet', effort: 'high', schema: EQUIVALENCE_SCHEMA })
      .then(e => ({ c, e })).catch(() => null)
  ))).filter(Boolean)
  if (!checked.length) return { suspect, contract, outcome: 'agent-died-equivalence' }
  const equiv = checked.filter(x => x.e.equivalent)
  if (!equiv.length) return { suspect, contract, outcome: 'no-finding-not-equivalent' }

  const best = equiv.sort((a, b) => (a.c.loc + a.c.conceptCount) - (b.c.loc + b.c.conceptCount))[0]
  const steel = await agent(steelmanPrompt(contract, best.c, suspect), { label: `steelman:${suspect.id}`, phase: 'Steelman', agentType: 'Explore', model: 'sonnet', effort: 'xhigh', schema: STEELMAN_SCHEMA }).catch(() => null)
  if (!steel) return { suspect, contract, winner: best.c, equivalence: best.e, outcome: 'agent-died-steelman' }
  return { suspect, contract, winner: best.c, equivalence: best.e, steel, outcome: steel.verdict === 'confirm' ? 'confirmed' : 'dropped' }
}

// ---- Phase 1: Flag (the cost gate) ----
log(`Scope: ${scopeLine}`)
phase('Flag')
let rawSuspects = []
if (scope.mode === 'mechanism') {
  const seed = await agent(seedPrompt(scope.target), { label: `seed:${scope.target}`, phase: 'Flag', agentType: 'Explore', model: 'sonnet', effort: 'medium', schema: SUSPECT_SCHEMA }).catch(() => null)
  rawSuspects = (seed && seed.suspects) || []
} else {
  const found = await parallel(TELL_DEFS.map(t => () =>
    agent(flagPrompt(t), { label: `flag:${t.key}`, phase: 'Flag', agentType: 'Explore', model: 'sonnet', effort: 'medium', schema: SUSPECT_SCHEMA }).catch(() => null)
  ))
  rawSuspects = found.filter(Boolean).flatMap(r => r.suspects || [])
}

// Merge suspects whose line ranges overlap in the same file (unit names are
// free text, so they never match across finders); keep the smaller unit and
// the union of tells. A suspect with no named simpler shape is not a finding.
const overlaps = (a, b) => a.path === b.path && a.line <= b.lineEnd && b.line <= a.lineEnd
const suspects = []
for (const s of rawSuspects) {
  if (!s || !s.namedSimplerShape || !s.namedSimplerShape.trim()) continue
  if (!(s.lineEnd >= s.line)) s.lineEnd = s.line
  const i = suspects.findIndex(m => overlaps(m, s))
  if (i === -1) { suspects.push({ ...s, tells: [s.tell] }); continue }
  const m = suspects[i]
  const tells = m.tells.includes(s.tell) ? m.tells : [...m.tells, s.tell]
  suspects[i] = (s.lineEnd - s.line) < (m.lineEnd - m.line) ? { ...s, tells } : { ...m, tells }
}
for (const s of suspects) s.approxLoc = s.lineEnd - s.line + 1
const inScope = suspects.filter(s => s.approxLoc <= MAX_UNIT_LOC)
const tooLarge = suspects.filter(s => s.approxLoc > MAX_UNIT_LOC).map(s => ({ suspect: s, outcome: 'too-large' }))
log(`Flag: ${rawSuspects.length} raw → ${suspects.length} candidates (named simpler shape, merged by overlapping range) · ${tooLarge.length} too large to blind-reimplement (> ${MAX_UNIT_LOC} LOC)`)

// churn runs concurrently with the candidate pipeline (diff scope only)
const churnPromise = scope.mode === 'diff'
  ? agent(churnPrompt(), { label: 'churn', phase: 'Churn', agentType: 'Explore', model: 'sonnet', effort: 'medium', schema: CHURN_SCHEMA }).catch(() => ({ findings: [] }))
  : Promise.resolve({ findings: [] })

// ---- Phases 2–5: pipeline per candidate (scopes the expensive path to one unit) ----
phase('Contract')
const results = inScope.length ? await pipeline(
  inScope,
  (s) => agent(contractPrompt(s), { label: `contract:${s.id}`, phase: 'Contract', agentType: 'Explore', model: 'sonnet', effort: 'high', schema: CONTRACT_SCHEMA }).then(c => ({ ...c, id: s.id })).catch(() => null),
  (contract, s) => perCandidate(contract, s),
) : []

const churn = (await churnPromise) || { findings: [] }
const findings = results.filter(Boolean).concat(tooLarge)
const confirmed = findings.filter(f => f.outcome === 'confirmed')
const dropped = findings.filter(f => f.outcome === 'dropped')
const outOfScope = findings.filter(f => OUT_OF_SCOPE.includes(f.outcome))
const couldNotVerify = findings.filter(f => f.outcome.startsWith('agent-died-'))
log(`Verified: ${confirmed.length} confirmed accidental · ${dropped.length} load-bearing · ${outOfScope.length} out of scope / no finding · ${couldNotVerify.length} could-not-verify (agent died) · ${(churn.findings || []).length} churn`)

// ---- Phase 6: Synthesize (markdown is the return) ----
phase('Synthesize')
const report = await agent(
  `${CTX}\n\nYou are the synthesis lead for a counterfactual-review. Below are VERIFIED results — already adversarially filtered; trust them. Do not invent findings; you may merge near-duplicates and sharpen wording. Match the user's terse house voice.\n\nSCOPE: ${scopeLine}\n\n=== CONFIRMED ACCIDENTAL COMPLEXITY (steelman found no live case) ===\n${JSON.stringify(confirmed.map(packConfirmed), null, 2)}\n\n=== LOAD-BEARING (dropped — steelman named a live case; these double as missing-test reports) ===\n${JSON.stringify(dropped.map(packDropped), null, 2)}\n\n=== OUT OF SCOPE / NO FINDING (too-large: over ${MAX_UNIT_LOC} LOC, never attempted; flag-only: too entangled; abstain: contract too sparse; no-finding-*: reimplementation tried, not equivalent or did not compile) ===\n${JSON.stringify(outOfScope.map(packCNV), null, 2)}\n\n=== COULD NOT VERIFY (an agent died at the named stage — evidenced suspects left unjudged) ===\n${JSON.stringify(couldNotVerify.map(packCNV), null, 2)}\n\n=== CHURN (diff scope; change-for-its-own-sake) ===\n${JSON.stringify(churn.findings || [], null, 2)}\n\nProduce these sections (omit one only when it has zero items, except the header):\n# Counterfactual Review — ${scopeLine}\n<one summary line: C flagged · V confirmed accidental · D load-bearing · O out-of-scope · X could-not-verify · grounding tally (a/b/c)>\n## Accidental complexity (confirmed)\n  A table: | unit | shipped (LOC) | simplest equiv (LOC/concepts, framing) | rung | action | confidence |. Then a detail block per finding: the named simpler shape, the delta, the winning candidate code (fenced), and the missing test if any. Order by confidence × leverage. If a churn finding exists it LEADS the whole report.\n## Churn (change-for-its-own-sake)\n  Each: path:line — before→after shape — why it is not better. [blocker]-class.\n## Load-bearing (dropped)\n  Each: unit — the live case the steelman named — the missing test that should pin it.\n## Out of scope / no finding\n  Each: unit (path:line-lineEnd, ~LOC) — why, from the outcome — then the tell and the finder's named simpler shape (the human's lead). For too-large: end the line with the route — \`counterfactual-review mechanism <path:symbol>\` on the smallest sub-unit that carries the tell, or \`/design-interface\` when the mechanism's interface is the open question.\n## Could not verify (agent died)\n  Each: unit — the stage that died (from the agent-died-* outcome). Never silently dropped; re-run to judge.\nConfidence = grounding rung × steelman strength × contract completeness — (a)+none+tests+callsites highest, (c)+hypothetical+sparse lowest shippable. End with the routing block:\n- collapse-abstraction / inline / delete-branch → \`/simplify\` (or \`/design-interface\` first when the simpler shape moves a seam)\n- live cases the steelman surfaced (dropped findings are missing-test reports) → ship the test, then re-run \`/pre-ship-check\`\n"That's routing, not fixing."`,
  { label: 'synthesize', phase: 'Synthesize', model: 'opus', effort: 'high' })

return {
  scope: scopeLine,
  counts: { flagged: suspects.length, confirmed: confirmed.length, dropped: dropped.length, outOfScope: outOfScope.length, couldNotVerify: couldNotVerify.length, churn: (churn.findings || []).length },
  // structured mirrors of the report sections — consumed by callers that apply
  // (ruthless-simplify feeds winner.code into its apply queue); keep in sync with the pack helpers
  confirmed: confirmed.map(packConfirmed),
  dropped: dropped.map(packDropped),
  outOfScope: outOfScope.map(packCNV),
  couldNotVerify: couldNotVerify.map(packCNV),
  report,
}
