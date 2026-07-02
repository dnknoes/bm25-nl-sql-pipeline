# Safety notes

This repository is a **clean-room, synthetic portfolio showcase**. It was written
from scratch to demonstrate an architecture; it contains no proprietary code,
data, credentials, or infrastructure details.

## What is safe here

- **All data is fictional.** The `demo` schema (support tickets, agents, teams,
  service levels, tags) was invented for this repo. No real records, IDs, or
  schemas.
- **No credentials or secrets.** There are no API keys, tokens, passwords, or
  connection strings anywhere. `.env` is git-ignored; `.env.example` contains only
  non-secret placeholder settings for the offline mock provider.
- **No network, no external services.** The demo, eval, and tests run entirely
  offline against a deterministic mock LLM and a mock database.
- **No hostnames or internal identifiers.** No employer names, internal hosts,
  usernames, project codenames, part numbers, or process/station identifiers.
- **Read-only by construction.** The engine only ever generates and executes
  read-only SELECT queries; write statements are rejected by the validator.

## Runtime safety (the product's own guardrails)

Independently of the sanitization above, the pipeline enforces query safety at
runtime — see [docs/sql-guardrails.md](docs/sql-guardrails.md):

- read-only, single-statement queries only (checked on a normalized string that
  blanks literals and strips comments, so keywords inside data can't trigger or
  hide a rule);
- no `SELECT *` (including qualified `alias.*`); no implicit comma joins; JOINs
  must have `ON`; always-true/constant/self-referential join conditions rejected;
- only tables the retriever surfaced may be queried;
- every query must be filtered (`WHERE`), and queries against high-volume/event
  tables must include a real time predicate on a temporal column;
- `LIMIT` is injected/clamped (offset,count and multiple-LIMIT forms rejected);
  an `EXPLAIN` row budget (product of per-table estimates) bounds scan cost and
  **fails closed** on unknown estimates;
- execution is timeout-bounded.

These are **heuristic** checks (not a full SQL parser) — defense-in-depth for a
synthetic showcase, not a complete SQL firewall. See
[docs/sql-guardrails.md](docs/sql-guardrails.md).

## If you fork or extend this

- Keep `.env` out of version control (it already is).
- If you wire a **real** `DbAdapter`, point it at a read-only account and keep the
  guardrails on.
- Do not add real schemas, data dumps, or logs to `examples/` — regenerate
  synthetic fixtures instead. See
  [docs/sanitization-notes.md](docs/sanitization-notes.md).

## Provenance

The design derives from the author's prior work on lexical NL-to-SQL retrieval.
This repo is an independent reimplementation over an invented domain; no source,
data, or configuration was carried over. See
[docs/sanitization-notes.md](docs/sanitization-notes.md) for the sanitization
policy applied during extraction.
