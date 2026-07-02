# Architecture

The pipeline is a linear sequence of small, single-responsibility modules wired
together by [src/index.ts](src/index.ts) (`createQueryBot`). Every external
dependency (LLM, database) is injected, so the same engine runs against offline
mocks or real services.

## Module map

```
src/
├─ index.ts                 createQueryBot: config merge + run() orchestration
├─ types.ts                 shared contracts (QueryPlan, DataDictionary, adapters, config)
│
├─ guards/
│  ├─ policy.ts             defaultConfig(): all defaults + safety budgets (no secrets)
│  └─ explainGuard.ts       EXPLAIN row-budget pre-execution guard
│
├─ retrieval/
│  ├─ tokenize.ts           deterministic tokenizer (keeps snake_case, drops stopwords)
│  ├─ bm25.ts               self-contained BM25 index + scorer
│  ├─ indexMetadata.ts      3 independent BM25 corpora: tables / columns / relationships
│  ├─ indexExamples.ts      BM25 corpus over example queries (from examples.json)
│  └─ retrieve.ts           select a tight schema slice + similar examples
│
├─ metadata/
│  ├─ readMetadata.ts       load tables/columns/relationships JSON from disk
│  └─ syntheticMetadata.ts  canonical in-code copy of the synthetic data dictionary
│
├─ planner/
│  └─ plan.ts               planQuery: strict JSON plan + validatePlan (gate)
│
├─ sql/
│  ├─ generate.ts           generateSql: prompt → fenced SQL → validate
│  └─ validate.ts           static, fail-closed SQL validator (regex heuristics)
│
├─ executor/
│  └─ execute.ts            run validated SQL through the DB adapter (timeout-bounded)
│
├─ summarizer/
│  ├─ summarize.ts          evidence-only text summary (no invented numbers)
│  └─ toCsv.ts              RFC4180-style CSV serialization
│
├─ llm/
│  └─ mockLlm.ts            deterministic offline chat stub (planner + generator)
│
├─ db/
│  └─ mockDb.ts             deterministic offline DB (EXPLAIN + canned SELECT rows)
│
└─ runtime/
   └─ runPipeline.ts        buildOfflinePipeline(): mocks + fixtures wiring
```

## Data flow

`run(request)` in [src/index.ts](src/index.ts):

1. **ensureLoaded** — read the data dictionary once, build BM25 indexes
   (metadata + examples), cache them on the instance.
2. **retrieve** — BM25-rank tables for the question, take their most relevant
   columns and connected relationships, and the top example queries. This is the
   only "schema" the downstream stages ever see.
3. **planQuery** — the LLM returns a strict `QueryPlan` JSON object. It is parsed
   and validated (all required fields, correct types, valid `risk_level`). No raw
   SQL is allowed at this stage.
4. **generateSql** — the LLM writes one read-only `SELECT` following the plan,
   using only the retrieved schema. The output is unwrapped from its fenced block
   and immediately handed to `validateSql`.
5. **validateSql** — static guardrails throw on anything unsafe (see
   [docs/sql-guardrails.md](docs/sql-guardrails.md)); returns possibly
   LIMIT-adjusted SQL.
6. **explainAndGuard** — runs `EXPLAIN`, sums estimated rows scanned, rejects if
   over budget (fail-open only on unparseable estimates).
7. **executeQuery** — runs the validated SQL via the DB adapter with a timeout.
8. **summarize + toCsv** — produce an evidence-only summary and a CSV export.

Hard failures (unretrievable schema, invalid plan, unsafe SQL) surface as thrown
errors from `run()`. There is intentionally **no clarify/ask branch** in this
lexical pipeline — the caller decides how to present a rejection.

## Design principles

- **Dependency inversion at the edges.** The core never imports a DB driver or an
  HTTP client; it depends on `LlmAdapter` / `DbAdapter` interfaces only.
- **Fail closed.** Retrieval keeps context small; the planner constrains the shape;
  the validator rejects when unsure; the EXPLAIN guard bounds cost.
- **No hidden state, no globals.** All configuration flows through `QueryBotConfig`;
  indexes are cached per instance.
- **Everything is inspectable.** BM25 is ~50 lines of readable code, not an opaque
  library; the validator is explicit regex rules, not a black box.
