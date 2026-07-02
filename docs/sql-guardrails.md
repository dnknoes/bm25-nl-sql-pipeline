# SQL guardrails

Generated SQL is never trusted. It passes through two independent guards before
it can run: a **static validator** (no database needed) and an **EXPLAIN
row-budget guard** (a cheap database round-trip). Both **fail closed** — they
throw rather than let a questionable query through.

## 1. Static validator

[src/sql/validate.ts](../src/sql/validate.ts). Dependency-free regex heuristics
(intentionally *not* a full SQL parser — a parser is heavier and its own attack
surface; heuristics that reject-when-unsure are safer for a showcase). String and
double-quoted literals are blanked first (`stripStrings`) so keywords inside data
never trigger a rule.

Rules, in order:

| Rule | Rejects |
|------|---------|
| **single statement** | more than one `;`, or a `;` that isn't the trailing one |
| **read-only start** | anything not beginning with `SELECT` / `WITH … SELECT` / `SHOW` / `DESCRIBE` / `EXPLAIN` |
| **forbidden keywords** | `insert`, `update`, `delete`, `drop`, `truncate`, `alter`, `create`, `replace`, `grant`, `revoke`, `call`, `load`, `INTO OUTFILE/DUMPFILE`, `INFILE` |
| **no SELECT \*** | `select *` (forces explicit column lists) |
| **JOIN has ON** | a `JOIN` with no `ON` clause |
| **no cartesian** | `ON 1=1` |
| **known tables** | any `FROM`/`JOIN` table not in the retrieved set |
| **time window** | (policy) a missing `WHERE` when a time window is required |

If all pass, `enforceLimit` **injects** a `LIMIT` (the configured
`defaultLimit`) when none is present, or **clamps** an existing `LIMIT` down to
`hardMaxLimit`. A plan whose intent/filters mark an intentional unbounded export
gets `hardMaxLimit` instead of the smaller default.

The known-tables rule is what makes retrieval a security boundary, not just a
relevance optimization: a table the retriever never surfaced can't appear in
valid SQL.

## 2. EXPLAIN row-budget guard

[src/guards/explainGuard.ts](../src/guards/explainGuard.ts). Runs
`EXPLAIN <sql>`, sums the estimated `rows` scanned across the plan rows, and
throws if the total exceeds `policy.explainMaxRows`. This catches queries that
are *syntactically* fine but would scan an enormous amount of data (missing
selective filter, accidental fan-out).

It is deliberately **fail-open on unparseable estimates**: if the EXPLAIN output
has no numeric `rows` it lets the query proceed to the timeout-bounded executor
rather than blocking on an unknown plan shape. This leniency is documented rather
than silent.

## Policy knobs

All budgets live in [src/guards/policy.ts](../src/guards/policy.ts)
(`defaultConfig`) and are overridable via `createQueryBot({ config })`:

| knob | default | meaning |
|------|---------|---------|
| `defaultLimit` | 100 | injected when SQL has no LIMIT |
| `hardMaxLimit` | 1000 | absolute ceiling; larger LIMITs are clamped |
| `requireTimeWindowByDefault` | true | require a WHERE unless the plan opts out |
| `explainMaxRows` | 5,000,000 | max estimated rows scanned |
| `executionTimeoutMs` | 300,000 | executor timeout |

No secrets or hostnames live in policy — only numeric/behavioral defaults.

## Ordering contract

`validate → explainAndGuard → executeQuery`. Static validation is free and must
run first; the EXPLAIN guard only runs on already-validated SQL; execution only
runs on guarded SQL.
