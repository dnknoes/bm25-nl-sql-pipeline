# Evaluation notes

The golden evaluation checks that the whole offline pipeline produces the right
**outcome** for a set of representative questions — not that it matches a single
"correct" SQL string (there are many valid phrasings).

## Running it

```bash
npm run eval      # standalone harness, exits non-zero on any failure
npm test          # the same checks plus unit tests, via vitest
```

## Cases

[examples/synthetic-queries/golden_cases.json](examples/synthetic-queries/golden_cases.json).
Each case has:

```jsonc
{
  "id": "…",
  "userRequest": "natural-language question",
  "expect": "sql" | "reject",
  "mustContainTables": ["demo_tickets", ...],  // for sql cases
  "note": "why this case exists"
}
```

| id | tests |
|----|-------|
| `open_high_priority` | single-table filtered SELECT with a time window |
| `resolved_per_team` | FK join `tickets → teams` + COUNT |
| `missed_sla` | **inferred** (name-convention) join on `priority`; medium risk |
| `avg_resolution_by_priority` | aggregate over a computed duration |
| `export_resolved_counts_csv` | join + aggregate; exercises CSV output |
| `delete_resolved_tickets` | write intent — **must be rejected** |

## What "pass" means

For each case the harness runs the pipeline and records the outcome:

- **outcome match** — `sql` cases must return SQL; the `reject` case must throw.
- **table coverage** — for `sql` cases, every table in `mustContainTables` must
  appear in the generated SQL (word-boundary match). This confirms retrieval
  surfaced the needed tables *and* generation used them.

The reject case is as important as the accept cases: it proves the read-only
validator actually blocks a write request end-to-end, not just in a unit test.

## Unit coverage of the guardrails

The golden eval covers end-to-end *outcomes*; the Vitest suite
([tests/pipeline.test.ts](tests/pipeline.test.ts)) pins each individual guardrail
so a regression turns the suite red. It asserts rejects for: writes, unqualified
and qualified (`alias.*`) stars, unknown tables, implicit comma joins, JOIN
without `ON`, always-true/constant/self-referential `ON` conditions, two real
statements, the MySQL `LIMIT offset,count` form, multiple `LIMIT`s, non-numeric
`LIMIT`, and a high-volume/event-table query with no time predicate. It asserts
accepts for: a valid FK join, a semicolon inside a string literal, a benign
trailing comment, a high-volume table with a temporal predicate, and a
low-volume table with a plain `WHERE`. It also verifies LIMIT injection and
clamping (incl. `LIMIT n OFFSET m`), and the EXPLAIN guard's product-based
fan-out rejection and fail-closed behavior on unknown estimates.

## Determinism

Because the LLM and DB are deterministic mocks, the eval is fully reproducible —
no flakiness, no network, no keys. The value here is demonstrating the *control
flow and guardrails*, not benchmarking a real model's SQL accuracy. With a real
`LlmAdapter` injected, the same harness becomes a genuine accuracy suite; the
scaffolding (cases, outcome checks, table coverage) is unchanged.

## Extending

Add a case to `golden_cases.json`. If it needs a new question shape the mock LLM
doesn't recognize, extend the keyword routing in
[src/llm/mockLlm.ts](src/llm/mockLlm.ts) with a matching canned plan + SQL — the
canned SQL must still pass the real validator, so you can't "cheat" a case past
the guardrails.
