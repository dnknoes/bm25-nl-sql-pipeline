# Planner contract

The planner is the gate between free-form language and SQL. Instead of asking the
model to write SQL directly, it must first emit a **strict structured plan** as a
single JSON object. The plan is parsed and validated before any SQL is generated.

Implementation: [src/planner/plan.ts](../src/planner/plan.ts).

## Why plan first?

- **Constrains the shape.** The model commits to tables, metrics, dimensions, a
  time window, and a join path *before* writing SQL, which makes the SQL step
  mechanical and easier to validate.
- **Surfaces risk.** The plan carries a `risk_level` the model must raise when it
  has to guess (missing time window, ambiguous metric).
- **Auditable.** The plan is returned to the caller alongside the SQL, so a human
  (or a downstream policy) can see *what the model thought it was doing*.

## The JSON schema

```jsonc
{
  "intent":      "string — one-line description of the question",
  "metrics":     ["string", ...],   // aggregates / measures
  "dimensions":  ["string", ...],   // group-by / breakdown columns
  "time_window": "string",          // e.g. "last 7 days"; "all time" opts out
  "grain":       "string",          // e.g. "day", "month"
  "filters":     ["string", ...],   // predicate descriptions
  "tables":      ["string", ...],   // MUST be a subset of retrieved tables
  "join_path":   ["A.col = B.col", ...],
  "risk_level":  "low" | "medium" | "high"
}
```

## System prompt

The planner's system message begins with the marker `ROLE: QUERY_PLANNER` and
instructs the model to:

- return **only** one JSON object (no markdown, no SQL);
- never invent tables/columns beyond the retrieved set;
- always include a time window unless the user explicitly opts out;
- pick a safe default and **raise `risk_level`** when required info is missing.

The user message carries `Question: <request>`, the retrieved schema hints
(tables with row counts, columns with types, relationships with confidence), and
the plan rules. Prior conversation turns are passed through (system messages
stripped).

## Validation

`extractFirstJsonObject` slices from the first `{` to the last `}` and
`JSON.parse`s it — tolerant of stray text around the object. `validatePlan` then
enforces:

- all nine required fields present;
- `metrics`, `dimensions`, `filters`, `tables`, `join_path` are arrays;
- `risk_level ∈ {low, medium, high}`;
- string fields coerced/trimmed.

Anything off-contract throws, aborting the request before SQL generation. This is
the first of two independent gates (the second is the SQL validator).

## Offline behavior

In the showcase, [src/llm/mockLlm.ts](../src/llm/mockLlm.ts) returns a canned,
fully-valid plan chosen by keyword-matching the question (`ROLE:` marker routes
planner vs. generator). This keeps the demo deterministic while exercising the
real parse/validate path — the mock's output still has to pass `validatePlan`.
