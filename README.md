# bm25-nl-sql-pipeline

A local, dependency-light **natural-language → SQL** pipeline built around
**hand-written BM25 lexical retrieval**. It turns a plain-English question into a
validated, read-only SQL query over a large relational schema — retrieving only
the relevant slice of the schema, planning the query as strict structured JSON,
generating SQL, and putting it through fail-closed safety guardrails before any
execution.

This is a **portfolio showcase**. Everything runs **offline** against a
**synthetic support-ticket dataset** using a deterministic mock LLM and a mock
database — no API keys, no network, no real data. The architecture mirrors an
earlier lexical-retrieval design that later informed a vector/RAG-based engine
(see [docs/evolution-to-rag.md](docs/evolution-to-rag.md)).

> All schema, data, and example queries in this repo are **fictional**. See
> [SAFETY_NOTES.md](SAFETY_NOTES.md) and
> [docs/sanitization-notes.md](docs/sanitization-notes.md).

---

## Why this exists

Text-to-SQL over a *wide* schema (hundreds of tables) has two hard problems:

1. **You can't put the whole schema in the prompt.** You need to retrieve the
   handful of tables/columns/relationships that actually matter for the question.
2. **You can't trust generated SQL.** It must be provably read-only, single
   statement, scoped, and bounded before it touches a database.

This project solves (1) with a small, transparent **BM25 lexical retriever** over
the data dictionary, and (2) with a **static, dependency-free SQL validator** plus
an **EXPLAIN row-budget guard**.

> The validator is **heuristic, not a full SQL parser** — a pragmatic
> defense-in-depth guardrail for a synthetic showcase, not a complete SQL
> firewall or an injection-safety guarantee. See
> [docs/sql-guardrails.md](docs/sql-guardrails.md) for exactly what it does and
> its documented limitations.

---

## Pipeline at a glance

```
question
   │
   ▼
[1] retrieve   BM25 over tables / columns / relationships + example queries
   │           → a tight, relevant schema slice
   ▼
[2] plan       LLM emits a strict JSON QueryPlan (never raw SQL)
   │           → validated: required fields, known tables, risk level
   ▼
[3] generate   LLM writes ONE read-only SELECT, following the plan
   │
   ▼
[4] validate   static guardrails: read-only, single-statement, no SELECT *
   │           (incl. alias.*), no implicit/cartesian joins, JOIN-has-ON,
   │           known-tables, time predicate (high-volume tables), bounded LIMIT
   ▼
[5] guard      EXPLAIN → reject if estimated rows scanned exceed the budget
   │
   ▼
[6] execute    run validated SQL via injected DB adapter (timeout-bounded)
   │
   ▼
[7] summarize  evidence-only summary + CSV (no invented numbers)
```

Each stage is a separate module under [src/](src/); see
[ARCHITECTURE.md](ARCHITECTURE.md).

---

## Quick start

```bash
npm install

# Run one question through the whole offline pipeline:
npm run demo -- "Which support teams resolved the most tickets this month"

# Run the golden-case evaluation:
npm run eval

# Types + tests:
npm run typecheck
npm test
```

`npm run demo` with no argument uses a default question. Try a write request to
see the guardrails reject it:

```bash
npm run demo -- "Delete all resolved tickets"
# -> [REJECTED] read-only queries only ...
```

---

## The synthetic domain

A small fictional customer-support schema (`demo` schema, `demo_*` tables):

| table                 | ~rows | purpose                                        |
|-----------------------|-------|------------------------------------------------|
| `demo_tickets`        | 5000  | tickets: status, priority, created/resolved    |
| `demo_ticket_events`  | 20000 | per-ticket lifecycle events                    |
| `demo_customers`      | 800   | customers who open tickets                      |
| `demo_agents`         | 50    | agents who resolve tickets                      |
| `demo_teams`          | 8     | teams agents belong to                          |
| `demo_service_levels` | 3     | SLA target minutes per priority                 |
| `demo_ticket_tags`    | 6000  | tags applied to tickets                         |

The data dictionary lives in [examples/synthetic-metadata/](examples/synthetic-metadata/)
as `tables.json`, `columns.json`, `relationships.json`, plus a small `examples.json`
few-shot corpus. Golden evaluation cases are in
[examples/synthetic-queries/golden_cases.json](examples/synthetic-queries/golden_cases.json).

---

## Real deployment shape

The engine is transport-agnostic. `createQueryBot({ llm, db, config })` takes
injected adapters:

```ts
interface LlmAdapter { chat(req: { model: string; messages: ChatMessage[] }): Promise<{ content: string }>; }
interface DbAdapter  { query<T>(req: { sql: string; timeoutMs?: number }): Promise<{ rows: T[] }>; }
```

In this showcase those are the offline mocks in [src/llm/](src/llm/) and
[src/db/](src/db/). In production you would pass a real chat client and a
read-only database connection — the pipeline logic is identical. See
[PIPELINE_NOTES.md](PIPELINE_NOTES.md).

---

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — module map and data flow
- [PIPELINE_NOTES.md](PIPELINE_NOTES.md) — stage-by-stage design notes
- [docs/lexical-retrieval.md](docs/lexical-retrieval.md) — BM25 math and indexing choices
- [docs/planner-contract.md](docs/planner-contract.md) — the strict plan JSON contract
- [docs/sql-guardrails.md](docs/sql-guardrails.md) — the validator + EXPLAIN guard
- [EVAL_NOTES.md](EVAL_NOTES.md) — how the golden eval works
- [docs/evolution-to-rag.md](docs/evolution-to-rag.md) — how this lexical design informed a later RAG engine
- [SAFETY_NOTES.md](SAFETY_NOTES.md) / [docs/sanitization-notes.md](docs/sanitization-notes.md) — synthetic-data policy

## License

See [LICENSE](LICENSE). All rights reserved; provided for portfolio review only.
