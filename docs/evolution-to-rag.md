# From lexical retrieval to RAG

This pipeline is the **lexical** ancestor of a later vector/RAG-based NL-to-SQL
engine. Keeping it as a standalone artifact is useful: the lexical approach is
simpler, fully transparent, and — for schema-heavy questions where the user's
words overlap with table/column names — often good enough. It also makes the
motivation for moving to embeddings concrete.

## What lexical BM25 does well

- **Transparency.** Scoring is ~50 lines you can read and reason about. You can
  explain *why* a table ranked where it did.
- **Determinism.** Same question → same retrieval, every time. No embedding drift,
  no model version to pin.
- **Zero infra.** No embedding service, no vector store, no index to keep warm.
- **Exact identifier matching.** Preserving snake_case tokens means
  `demo_service_levels` matches precisely, which is exactly what schema retrieval
  wants.

## Where it falls short

- **Vocabulary mismatch.** A user who asks about "response time" won't lexically
  match a column commented "resolution minutes". BM25 only connects words that
  literally overlap (or share a stem you tokenized for).
- **Synonyms and paraphrase.** "customers who complained" vs. a `tickets` table;
  "reps" vs. `agents`. Lexical retrieval misses these.
- **Intent beyond keywords.** Questions that describe a *goal* rather than naming
  *entities* retrieve poorly.

## What the RAG successor added

The later engine kept this exact **retrieve → plan → generate → validate**
skeleton and the fail-closed guardrails, but changed the retrieval stage and
added a clarification path:

- **Vector retrieval** over embedded schema descriptions (semantic match instead
  of pure lexical), typically with a lexical signal retained as a hybrid.
- **Entity/alias resolution** and an **ask/clarify branch** — when the request is
  ambiguous, the engine asks a question instead of guessing (this lexical pipeline
  deliberately has no ask branch; it throws or proceeds).
- **A richer data dictionary** feeding the embeddings.

## Why keep both

The guardrail and planning layers are identical across both engines — proof that
those safety concerns are **retrieval-agnostic**. Retrieval is a swappable front
end: BM25 here, vectors there, hybrid elsewhere. This repo isolates the lexical
front end so it can be studied (and reused) on its own.
