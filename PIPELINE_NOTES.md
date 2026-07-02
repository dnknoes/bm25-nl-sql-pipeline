# Pipeline notes

Stage-by-stage design notes to complement [ARCHITECTURE.md](ARCHITECTURE.md).

## Configuration

[src/guards/policy.ts](src/guards/policy.ts) `defaultConfig()` is the single
source of truth. It reads a few environment variables
(`LLM_MODEL`, `DIALECT`, `MAX_ROWS`) with safe fallbacks and otherwise hardcodes
conservative defaults. `createQueryBot` deep-merges caller overrides over these
and resolves `metadataDir` / `examplesFile` to absolute paths.

No credentials, hosts, or connection strings live in config — those belong to the
injected adapters, which the core never constructs.

## Retrieval (stages 1–2)

See [docs/lexical-retrieval.md](docs/lexical-retrieval.md). Indexes are built once
per `createQueryBot` instance and cached (`ensureLoaded`), so repeated `run()`
calls don't re-read fixtures or rebuild BM25 tables.

For this synthetic schema (7 tables) `maxTables = 12` means retrieval usually
returns all tables that share *any* vocabulary with the question. On a real wide
schema the same code returns a genuinely tight slice. Retrieval doubles as a
security boundary: the SQL validator's known-tables rule only admits tables the
retriever surfaced.

## Planner (stage 3)

See [docs/planner-contract.md](docs/planner-contract.md). Plan-first keeps SQL
generation mechanical and gives us a validated, auditable description of intent
and risk before any SQL exists.

## Generation + validation (stage 4)

[src/sql/generate.ts](src/sql/generate.ts) prompts with `ROLE: SQL_GENERATOR`, the
approved plan (authoritative), the retrieved schema, and style-only examples. It
unwraps the fenced ```sql block, normalizes the trailing semicolon, and hands off
to `validateSql` — generation and validation are one indivisible step, so unsafe
SQL can never escape the module. `validateSql` first runs a length-preserving
normalization that blanks string literals and strips `--`/`#`/`/* */` comments,
then applies the heuristic rules (read-only, single-statement, no `SELECT *`/
`alias.*`, no implicit/cartesian joins, known-tables, time predicate for
high-volume tables, bounded LIMIT). See [docs/sql-guardrails.md](docs/sql-guardrails.md).

## EXPLAIN guard + execution (stages 5–6)

The EXPLAIN guard bounds *cost* by estimating rows examined as the **product** of
per-table `rows` estimates (a conservative fan-out proxy, overflow-clamped) and
**fails closed** if no numeric estimate is parseable; the executor bounds *time*
(`executionTimeoutMs`). The executor owns no connection lifecycle — it only calls
the injected `DbAdapter`, so pooling/retries are the adapter's concern
(dependency inversion).

## Summarize + CSV (stage 7)

[src/summarizer/summarize.ts](src/summarizer/summarize.ts) reports only what is
provable from the returned rows — row count, column names, numeric min/max. It
never makes statistical or causal claims the data doesn't support.
[src/summarizer/toCsv.ts](src/summarizer/toCsv.ts) emits RFC4180-style CSV.

## Offline doubles

- [src/llm/mockLlm.ts](src/llm/mockLlm.ts) — deterministic chat stub. Routes on the
  `ROLE:` marker (planner vs. generator) and picks a canned plan/SQL by
  keyword-matching the `Question:` line. Every canned plan still passes
  `validatePlan`; every canned SELECT still passes `validateSql`; the write case
  intentionally returns a `DELETE` so the validator's rejection path is exercised.
- [src/db/mockDb.ts](src/db/mockDb.ts) — deterministic DB. Returns a small row
  estimate for `EXPLAIN` and canned synthetic rows for `SELECT`, matched to the
  query shape.

Swapping either mock for a real adapter requires no change to the engine.

## Error model

`run()` throws on any hard failure — unretrievable schema, invalid plan, unsafe
SQL, or an over-budget EXPLAIN. There is **no clarify/ask branch** here; that
behavior belonged to a later RAG-based engine
([docs/evolution-to-rag.md](docs/evolution-to-rag.md)). Callers catch and decide
how to present a rejection (the demo prints `[REJECTED] …`).
