---
name: design-interface
disable-model-invocation: true
argument-hint: "<module, path, or path:symbol>"
description: Design-It-Twice panel — 3-4 parallel agents each design a radically different interface for one module, compared by depth, locality, and seam placement, ending in an opinionated recommendation. Use before implementing or reworking a module's interface.
---

# Design Interface

Explore alternative interfaces for one module by generating genuinely
different designs in parallel, then comparing them. Your first idea is
unlikely to be the best ("Design It Twice" — Ousterhout).

## Vocabulary (use exactly)

- **Module** — anything with an interface and an implementation (function,
  class, package, slice).
- **Interface** — everything a caller must know: types, invariants, error
  modes, ordering, config, perf. Not just the signature.
- **Seam** — where an interface lives; behaviour can be altered there without
  editing in place.
- **Adapter** — a concrete thing satisfying an interface at a seam. One
  adapter = hypothetical seam; two = real.
- **Depth / leverage** — behaviour a caller can exercise per unit of
  interface learned.
- **Locality** — change, bugs, and knowledge concentrating in one place.

Full definitions, principles, and rejected framings: [LANGUAGE.md](LANGUAGE.md)
(also the vocabulary the `counterfactual-review` workflow cites).

## 1. Frame

Write a user-facing framing before spawning anything:

- The constraints any interface must satisfy — derived from callers and
  tests, not the current body.
- The module's dependencies, classified — the category picks the seam and
  test strategy:
  - **in-process** (pure computation, in-memory state) — no adapter; test
    through the interface directly.
  - **local-substitutable** (a local stand-in exists: PGLite, in-memory fs) —
    internal seam; test with the stand-in.
  - **remote but owned** (your own services over the network) — port at the
    seam; HTTP/queue adapter in production, in-memory adapter in tests.
  - **true external** (Stripe, Twilio) — injected port; mock adapter in tests.
- A rough illustrative sketch to make the constraints concrete — not a
  proposal.

Show it, then proceed immediately — the user reads while the agents work.

## 2. Panel

Spawn 3-4 agents in parallel (Agent tool, `model: "sonnet"`, `effort: "high"`;
on a harness with no Agent tool, write the designs yourself sequentially). Each gets the same technical brief — file
paths, coupling, dependency categories, what sits behind the seam, the
project's domain vocabulary, and the hard rule *read-only: no edits, no tmux,
no pkill/killall/unscoped kill, no background processes or service
restarts* — plus ONE design constraint:

1. **Minimize** — 1-3 entry points max; maximum leverage per entry point.
2. **Flexible** — support many use cases and extension.
3. **Common-caller** — make the dominant call site trivial.
4. **Ports & adapters** (only when cross-seam dependencies exist) — design
   around the ports.

Each agent returns: the interface (types + invariants + error modes +
ordering), a caller usage example, what the implementation hides, the
dependency/adapter strategy, and where its leverage is thin.

## 3. Compare and recommend

Present each design, then contrast by **depth**, **locality**, and **seam
placement**. End opinionated: which wins and why, with a hybrid proposal when
elements from different designs combine well. A strong read, not a menu.

Testing discipline for whichever design lands: the interface is the test
surface — tests assert observable outcomes through it and survive internal
refactors; implementation-level tests it supersedes get deleted, not layered
under.
