import type { DataDictionary, DataDictionaryColumn, QueryBotConfig, RetrievalResult } from '../types';
import { scoreBm25 } from './bm25';
import type { ExampleIndex } from './indexExamples';
import type { MetadataIndex } from './indexMetadata';

function topK(scores: Map<string, number>, k: number): { id: string; score: number }[] {
  return [...scores.entries()]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

/**
 * Stage 2 — select a tight, relevant slice: a handful of tables, their most
 * relevant columns, connected relationships, and a few similar example queries.
 * Keeps model context small and discourages copying irrelevant literals.
 */
export function retrieve(
  dd: DataDictionary,
  idx: MetadataIndex,
  examples: ExampleIndex,
  cfg: QueryBotConfig,
  userRequest: string,
): RetrievalResult {
  // Tables (min 5 candidates, capped at maxTables)
  const tableHits = topK(scoreBm25(idx.bm25Tables, userRequest), Math.max(5, cfg.retrieval.maxTables));
  const tableIds = new Set(tableHits.map((h) => h.id));
  const tables = dd.tables.filter((t) => tableIds.has(`${t.schema}.${t.name}`)).slice(0, cfg.retrieval.maxTables);
  const tableNames = new Set(tables.map((t) => t.name));

  // Columns: re-score per table (question + table name), cap per table
  const columns: DataDictionaryColumn[] = [];
  const colsByTable = new Map<string, DataDictionaryColumn[]>();
  for (const c of dd.columns.filter((c) => tableNames.has(c.table))) {
    const arr = colsByTable.get(c.table) || [];
    arr.push(c);
    colsByTable.set(c.table, arr);
  }
  for (const t of tables) {
    const local = scoreBm25(idx.bm25Columns, `${userRequest} ${t.name}`);
    const ranked = (colsByTable.get(t.name) || [])
      .slice()
      .sort(
        (a, b) =>
          (local.get(`${b.schema}.${b.table}.${b.name}`) || 0) - (local.get(`${a.schema}.${a.table}.${a.name}`) || 0),
      )
      .slice(0, cfg.retrieval.maxColumnsPerTable);
    columns.push(...ranked);
  }

  // Relationships: every edge touching a selected table
  const relationships = dd.relationships.filter((r) => tableNames.has(r.from.table) || tableNames.has(r.to.table));

  // Examples: top-k by BM25 over the example SQL corpus
  const exHits = topK(scoreBm25(examples.bm25, userRequest), cfg.retrieval.maxExamples);
  const exList = exHits
    .map((h) => {
      const doc = examples.exampleDocs.find((d) => d.id === h.id);
      return doc ? { id: doc.id, sql: doc.sql, score: h.score } : null;
    })
    .filter((x): x is { id: string; sql: string; score: number } => x !== null);

  return { tables, columns, relationships, examples: exList };
}
