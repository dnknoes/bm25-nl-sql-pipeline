# SQL guardrails

Generated SQL is never trusted. It passes through two independent guards before
it can run: a **static validator** (no database needed) and an **EXPLAIN
row-budget guard** (a cheap database round-trip). Both **fail closed** — they
throw rather than let a questionable query through.

> **Honest scope.** These are regex/heuristic checks over a normalized query
> string, **not a full SQL parser**. They are a defense-in-depth guardrail for a
> synthetic showcase, tuned to *reject when unsure*. They are **not** a complete
> SQL firewall and do not guarantee injection safety. Production hardening would
> use an AST-based parser, parameterized queries, a strict read-only database
> role, and query observability — in addition to (or instead of) these checks.

## 1. Static validator

[src/sql/validate.ts](../src/sql/validate.ts).

**Normalization first.** Before any rule runs, the SQL is passed through a
single left-to-right, length-preserving `normalize()` pass that **blanks string /
double-quoted literals AND strips `--`, `#`, and `/* */` comments**. Blanking is
length-preserving so character indices stay aligned with the original (used for
LIMIT clamping). Because both literals and comments are neutralized, a keyword or
semicolon inside a string or comment can neither *trigger* a rule (false reject)
nor *hide* one (bypass). All rules below run on this normalized string.

Rules, in order:

| Rule | Rejects |
|------|---------|
| **single statement** | more than one `;`, or a `;` that isn't the trailing one (counted on normalized SQL, so `;` inside a literal is ignored) |
| **read-only start** | anything not beginning with `SELECT` / `WITH … SELECT` / `SHOW` / `DESCRIBE` / `EXPLAIN` |
| **forbidden keywords** | `insert`, `update`, `delete`, `drop`, `truncate`, `alter`, `create`, `replace`, `grant`, `revoke`, `call`, `load`, `INTO OUTFILE/DUMPFILE`, `INFILE` |
| **no SELECT \*** | `SELECT *` **and** qualified `alias.*` / `table.*` (incl. backtick-quoted) — forces explicit column lists |
| **no implicit join** | a top-level comma in the `FROM` table list (`FROM a, b`) — use explicit `JOIN … ON` |
| **JOIN has ON** | a `JOIN` with no `ON` clause |
| **no cartesian / constant join** | `ON TRUE`/`ON FALSE`, numeric literal equality (`ON 1=1`, `ON 2=2`), string literal equality (`ON 'a'='a'`), and self-referential equality (`ON x = x`) |
| **known tables** | any `FROM`/`JOIN` table not in the retrieved set |
| **time predicate** | see policy below |

If all pass, `enforceLimit` handles the row ceiling:

- **injects** `LIMIT defaultLimit` when no LIMIT is present (or `hardMaxLimit`
  when the plan marks an intentional unbounded export);
- **clamps** the count of a single `LIMIT n` or `LIMIT n OFFSET m` down to
  `hardMaxLimit`;
- **rejects** the MySQL `LIMIT offset,count` form (ambiguous to clamp safely),
  **multiple** `LIMIT` clauses, and non-numeric LIMITs.

The known-tables rule is what makes retrieval a security boundary, not just a
relevance optimization: a table the retriever never surfaced can't appear in
valid SQL. Because implicit comma joins are rejected outright, every table must
follow `FROM`/`JOIN` and is therefore validated (no comma-listed table can slip
past extraction).

## 2. Time-predicate policy (high-volume / event tables)

When `requireTimeWindowByDefault` is on (default) and the plan has not opted out
(`time_window` = `all time` / `no time filter`):

- **every** query must be filtered — a missing `WHERE` is rejected; and
- any query touching a **high-volume / event table** must additionally include a
  real **time predicate** on a temporal column (`created_at`, `resolved_at`,
  `event_timestamp`) — a non-temporal `WHERE` alone is not enough.

A table is "high-volume / event-like" if its `approxRowCount` ≥ `1000` **or** its
name matches an event/log pattern (`*_events`, `*_logs`, `*_history`, `*_audit`,
`*_journal`). In the synthetic schema that is `demo_tickets`,
`demo_ticket_events`, and `demo_ticket_tags`; the small dimension tables
(`demo_teams`, `demo_service_levels`, `demo_agents`, `demo_customers`) require
only a `WHERE`. Accepted predicate shapes include `created_at >= …`,
`resolved_at BETWEEN …`, `event_timestamp >= CURRENT_DATE - INTERVAL 30 DAY`, and
`DATE(created_at) …`.

## 3. EXPLAIN row-budget guard

[src/guards/explainGuard.ts](../src/guards/explainGuard.ts). Runs
`EXPLAIN <sql>` and estimates the rows a nested-loop plan would examine. MySQL
EXPLAIN reports a **per-table** `rows` estimate; the work of joining them scales
with the **product** of those estimates, not the sum — so the guard multiplies
them (with an overflow clamp to `Number.MAX_SAFE_INTEGER`) and throws if the
product exceeds `policy.explainMaxRows`. This catches join fan-out that a simple
sum would miss (e.g. two 3,000-row tables → product 9,000,000, not 6,000).

It is deliberately **fail-closed on unknown cost**: if EXPLAIN yields no
parseable numeric estimate (empty string, `null`, or non-numeric — note JS
`Number('') === 0`, so empty values are explicitly treated as unknown, not as a
real 0), the guard refuses to run rather than guess.

## Policy knobs

All budgets live in [src/guards/policy.ts](../src/guards/policy.ts)
(`defaultConfig`) and are overridable via `createQueryBot({ config })`:

| knob | default | meaning |
|------|---------|---------|
| `defaultLimit` | 100 | injected when SQL has no LIMIT |
| `hardMaxLimit` | 1000 | absolute ceiling; larger LIMIT counts are clamped |
| `requireTimeWindowByDefault` | true | require a `WHERE` for all queries, and a time predicate for high-volume/event tables, unless the plan opts out |
| `explainMaxRows` | 5,000,000 | max estimated rows examined (product of per-table estimates) |
| `executionTimeoutMs` | 300,000 | executor timeout |

No secrets or hostnames live in policy — only numeric/behavioral defaults.

## Ordering contract

`validate → explainAndGuard → executeQuery`. Static validation is free and must
run first; the EXPLAIN guard only runs on already-validated SQL; execution only
runs on guarded SQL.

## Known limitations (by design)

Because this is heuristic and not an AST parser: it targets MySQL-style syntax;
`"…"` is treated as a string literal (not an ANSI quoted identifier); deeply
nested subqueries / derived tables in the `FROM` clause are not fully modeled;
and the EXPLAIN product is a conservative proxy, not the optimizer's true cost.
These are acceptable for a synthetic showcase and are the first things a
production port would replace.
