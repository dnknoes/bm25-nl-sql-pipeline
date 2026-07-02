# Lexical retrieval (BM25)

The retriever's job is to turn a natural-language question into a **small,
relevant slice of the schema** — a few tables, their most relevant columns, the
relationships that connect them, and a few similar example queries — so the
downstream LLM stages never see the whole data dictionary.

We use **BM25**, a classic lexical ranking function. It is transparent,
deterministic, dependency-free, and works well when questions and schema share
vocabulary (table/column names and comments). See
[docs/evolution-to-rag.md](evolution-to-rag.md) for where a lexical approach
falls short and why a later engine added vector retrieval.

## The scoring function

For a query term `t` and document `d` (implemented in
[src/retrieval/bm25.ts](../src/retrieval/bm25.ts)):

```
score(d, q) = Σ_t  IDF(t) · ( f(t,d) · (k1 + 1) ) / ( f(t,d) + k1 · (1 - b + b · |d| / avgdl) )
```

- `f(t,d)` — term frequency of `t` in `d`
- `|d|` — document length (token count); `avgdl` — average over the corpus
- `k1 = 1.2` — term-frequency saturation
- `b = 0.75` — length normalization strength

We use the **smoothed, non-negative IDF** variant:

```
IDF(t) = ln( 1 + (N - df(t) + 0.5) / (df(t) + 0.5) )
```

where `N` is the corpus size and `df(t)` the number of documents containing `t`.
The `1 +` inside the log keeps IDF ≥ 0, avoiding the negative weights the raw
Robertson/Sparck-Jones form can produce for very common terms.

## Tokenization

[src/retrieval/tokenize.ts](../src/retrieval/tokenize.ts):

- lowercase
- replace every run of non-`[a-z0-9_]` characters with a space
- split on whitespace, keep tokens of length ≥ 2
- drop stopwords — both generic English function words **and** query-command
  noise (`show`, `get`, `list`, `all`, `table`, `query`, `sql`, …)

**Underscores are preserved**, so `demo_service_levels` survives as a single
token and matches identifiers exactly. This is deliberate: schema vocabulary is
snake_case, and splitting on underscores would blur distinct columns together.

## Three independent corpora

[src/retrieval/indexMetadata.ts](../src/retrieval/indexMetadata.ts) builds
**separate** BM25 indexes for tables, columns, and relationships rather than one
merged index. Reasons:

- Different granularities shouldn't compete on the same length normalization —
  a long column list would otherwise drown out a short table comment.
- We want to rank tables *first*, then re-rank columns **within** the chosen
  tables, which needs a column index queried independently.

Document text per corpus:

- **table** → `schema.name` + table comment
- **column** → `schema.table.name` + data type + column comment
- **relationship** → kind + `from`/`to` qualified columns + reason

## Assembling the slice

[src/retrieval/retrieve.ts](../src/retrieval/retrieve.ts):

1. **Tables** — BM25-rank the table corpus for the question and take the top
   `max(5, maxTables)` *scoring* candidates (the floor widens the shortlist when
   scores exist). Note this ranks among tables that actually match query terms —
   an empty or all-stopword question produces no scores and therefore no tables;
   it does not manufacture a fixed minimum.
2. **Columns** — for each chosen table, re-score the column corpus with
   `"<question> <table name>"` and keep the top `maxColumnsPerTable`. Scoping the
   re-score by table name biases toward that table's own columns.
3. **Relationships** — keep every relationship edge touching a chosen table, so
   the planner can see valid join paths (and their confidence).
4. **Examples** — BM25-rank the example-query corpus and take the top
   `maxExamples` as *style-only* few-shot hints.

The result is a `RetrievalResult` — the entire "world" the planner and generator
are allowed to reference. Anything outside it is, by construction, off-limits and
caught later by the validator's known-tables check.

## Example few-shot corpus

Example queries load from a single `examples.json`
([examples/synthetic-metadata/examples.json](../examples/synthetic-metadata/examples.json))
as an array of `{ id, sql }`. `extractSql()` strips any leading prose so only the
statement is indexed. (An earlier design read a directory of `.sql` files; a
single JSON file is tidier for a self-contained showcase.)
