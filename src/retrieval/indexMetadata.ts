import type { DataDictionary, DataDictionaryColumn, DataDictionaryTable, Relationship } from '../types';
import { buildBm25Index, type Bm25Index, type Doc } from './bm25';

export interface MetadataIndex {
  tableDocs: Doc[];
  columnDocs: Doc[];
  relationshipDocs: Doc[];
  bm25Tables: Bm25Index;
  bm25Columns: Bm25Index;
  bm25Relationships: Bm25Index;
}

const tableText = (t: DataDictionaryTable): string => [`${t.schema}.${t.name}`, t.tableComment || ''].join(' ');
const columnText = (c: DataDictionaryColumn): string =>
  [`${c.schema}.${c.table}.${c.name}`, c.dataType, c.columnType || '', c.columnComment || ''].join(' ');
const relText = (r: Relationship): string =>
  [r.kind, `${r.from.schema}.${r.from.table}.${r.from.column}`, '->', `${r.to.schema}.${r.to.table}.${r.to.column}`, r.reason].join(' ');

/**
 * Build three INDEPENDENT BM25 corpora (tables / columns / relationships) so
 * retrieval can surface a small relevant schema slice instead of dumping the
 * whole schema into the model.
 */
export function buildMetadataIndex(dd: DataDictionary): MetadataIndex {
  const tableDocs: Doc[] = dd.tables.map((t) => ({ id: `${t.schema}.${t.name}`, text: tableText(t) }));
  const columnDocs: Doc[] = dd.columns.map((c) => ({ id: `${c.schema}.${c.table}.${c.name}`, text: columnText(c) }));
  const relationshipDocs: Doc[] = dd.relationships.map((r, i) => ({ id: `rel:${i}`, text: relText(r) }));

  return {
    tableDocs,
    columnDocs,
    relationshipDocs,
    bm25Tables: buildBm25Index(tableDocs),
    bm25Columns: buildBm25Index(columnDocs),
    bm25Relationships: buildBm25Index(relationshipDocs),
  };
}
