# Sanitization notes

This repo was produced by a **clean-room reimplementation**: the *architecture and
techniques* were carried over from prior work, but **no source files, schemas,
data, prompts, or configuration were copied**. Every file here was written fresh
for an invented domain.

## Policy applied during extraction

1. **Synthetic domain only.** The customer-support schema is fictional. No real
   table names, column names, comments, row counts, or relationships from any
   production system appear here.
2. **No identifiers.** No employer names, product/site codenames, internal
   hostnames or domains, usernames, serials, part numbers, or process/station
   names. Generic domain vocabulary (ticket, agent, team, priority, SLA) is used
   because it is universal to the support domain, not specific to any system.
3. **No secrets.** No tokens, JWTs, passwords, DB credentials, or connection
   strings — in code, config, history, or docs. The only environment file is a
   non-secret `.env.example`.
4. **No real prompts or examples.** The few-shot example queries and golden cases
   are written from scratch over the synthetic schema.
5. **Offline doubles.** The LLM and DB are deterministic mocks so the repo is
   runnable and reviewable without any external service or key.
6. **Restrictive license.** Published for portfolio review only (see
   [../LICENSE](../LICENSE)); `package.json` is `private` / `UNLICENSED`.

## What was intentionally kept

Only **generic, reusable engineering ideas**, none of which are proprietary:

- BM25 lexical retrieval with standard parameters and smoothed IDF.
- The retrieve → plan → generate → validate → execute → summarize pipeline shape.
- A strict JSON planning contract.
- Fail-closed static SQL validation and an EXPLAIN row-budget guard.
- Dependency inversion for the LLM and DB.

These are well-known techniques; the value on display is how they are combined and
implemented, not any specific dataset or system.

## Verifying

The repo contains no `.env` (only `.env.example`), no data dumps, and no logs.
A reviewer can confirm the synthetic-only claim by reading
[../examples/synthetic-metadata/](../examples/synthetic-metadata/) and
[../src/metadata/syntheticMetadata.ts](../src/metadata/syntheticMetadata.ts) —
the single canonical, invented data dictionary the whole pipeline runs on.
