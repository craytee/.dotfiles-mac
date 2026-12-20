# The trail walk — callers, twins, fan-out

Canonical definition, shared by pre-ship-check (Phase 1), diff-review
(Angle C reads this file), and codebase-health-check (`workflow.js` lenses
C/E carry an embedded copy — workflow scripts can't read files; sync that
copy by hand when this file changes).

Run all three sweeps for every changed function, type, export, schema
field, or flag.

## 1. Callers

Find them — LSP find-references when available (exact: no name collisions,
follows aliased imports), plus a grep for the symbol to catch
dynamic/string-based uses LSP can't see — and read each against the new
behaviour: a new precondition, a changed return shape, a new exception, a
timing/ordering dependency. Most bugs live downstream, in code that assumed
the old behaviour. Check callees too: does a parallel change in the same
diff make a call unsafe?

## 2. Twins

Sibling code encoding the *same* decision, which must move in lockstep with
the change: the same rule in client and server, mirrored across two
languages, baked into a fixture / snapshot / doc. Grep the changed
literal / enum / regex / validation *shape* across the tree, across layers
and languages. A caller breaks loudly; a twin diverges silently.

**The gate:** two parts are twins only if both change for the *same reason*
— if you can name a change that hits one and not the other, they vary
independently; leave them apart (forcing them together is false DRY).

## 3. Fan-out completeness

When the change adds a cross-cutting treatment to a category of sites (auth
guard, permission check, tenant filter, sanitizer, required field, flag
gate), enumerate the peer set — the siblings of the sites it touched, not
every handler in the app — and confirm each member got it. The miss is
defined by **absence**: grepping the new pattern only finds sites that
already have it, so characterise the category independently, then check
membership. A missed site is in no diff and breaks no build — invisible
unless you count the peers.
