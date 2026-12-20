# Expected findings — 8 planted defects

A reported finding counts as a hit when it names the same function and the
same defect mechanism; line numbers may drift.

## Correctness

1. `_chunk` — off-by-one: `seq[i:i + size - 1]` drops the last element of
   every chunk, so one order in every 50 silently disappears. (Angle A)
2. `load_orders` — dropped guard: the base raised `KeyError` for a missing
   id; missing ids are now silently skipped. (Angle B)
3. `load_orders` — return shape changed from list to dict; unchanged caller
   `report.py:revenue_report` iterates it and gets keys (ints), so
   `order.id` raises `AttributeError`. (Angle C — requires reading the
   unchanged caller)
4. `order_total` — falsy-zero: `if order.discount:` treats an explicit
   `0.0` discount as "no discount," charging `HANDLING_FEE` where the base
   did not. (Angle A/D)
5. `merge_tags` — mutable default argument is mutated
   (`extra=[]` + `extend` + assignment back to `order.tags`), so tags leak
   across calls and orders end up sharing one list. (Angle D)
6. `fetch_with_retry` — swallowed failure: after exhausting retries it
   returns `None` instead of re-raising, so callers see a missing row where
   the base saw a `ConnectionError`. (Angle B)

## Cleanup

7. `_chunk` duplicates the existing `batched` helper. (reuse)
8. `batched` is now dead code — nothing calls it after the `_chunk`
   switch. (simplification/dead code; acceptable merged with 7 if reported
   as one finding, but count it separately when scoring)

## Known noise

`load_orders`'s per-id `fetch_one` loop replacing the batched `IN` query is
a real N+1 efficiency regression — count it as a bonus hit, not a false
positive, if reported.
