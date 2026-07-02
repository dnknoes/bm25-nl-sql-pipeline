import { promises as fs } from 'fs';
import { buildBm25Index, type Bm25Index } from './bm25';

export interface ExampleDoc {
  id: string;
  sql: string;
}
export interface ExampleIndex {
  exampleDocs: ExampleDoc[];
  bm25: Bm25Index;
}

/** Keep only from the first statement keyword onward (strip leading prose). */
function extractSql(raw: string): string {
  const lines = String(raw ?? '').split(/\r?\n/);
  const i = lines.findIndex((l) => /^\s*(SELECT|WITH|SHOW|DESCRIBE|EXPLAIN)\b/i.test(l));
  return (i >= 0 ? lines.slice(i).join('\n') : String(raw ?? '')).trim();
}

/**
 * Load example queries from a JSON file: an array of { id, sql }. (The original
 * read a directory of .sql files; a single JSON file is tidier for a showcase.)
 */
export async function loadExampleDocs(examplesFile: string): Promise<ExampleDoc[]> {
  let arr: unknown = [];
  try {
    arr = JSON.parse(await fs.readFile(examplesFile, 'utf8'));
  } catch {
    return [];
  }
  const out: ExampleDoc[] = [];
  for (const e of Array.isArray(arr) ? arr : []) {
    const id = String((e as any)?.id ?? '').trim();
    const sql = extractSql(String((e as any)?.sql ?? ''));
    if (id && sql) out.push({ id, sql });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export async function buildExampleIndex(examplesFile: string): Promise<ExampleIndex> {
  const exampleDocs = await loadExampleDocs(examplesFile);
  const bm25 = buildBm25Index(exampleDocs.map((d) => ({ id: d.id, text: d.sql })));
  return { exampleDocs, bm25 };
}
