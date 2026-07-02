import type { ChatMessage, LlmAdapter, QueryBotConfig, QueryPlan, RetrievalResult } from '../types';
import { validateSql } from './validate';

function schemaContext(retrieved: RetrievalResult, maxColsPerTable: number): string {
  const byTable = new Map<string, string[]>();
  for (const c of retrieved.columns) {
    const key = `${c.schema}.${c.table}`;
    const arr = byTable.get(key) || [];
    if (arr.length < maxColsPerTable) arr.push(`${c.name} (${c.dataType})`);
    byTable.set(key, arr);
  }
  const tableLines = retrieved.tables.map((t) => `- ${t.schema}.${t.name}: ${(byTable.get(`${t.schema}.${t.name}`) || []).join(', ')}`);
  const relLines = retrieved.relationships.map(
    (r) => `- ${r.from.table}.${r.from.column} = ${r.to.table}.${r.to.column} (${r.kind}, conf=${r.confidence})`,
  );
  return ['TABLES + COLUMNS', ...tableLines, '', 'RELATIONSHIPS (avoid cartesian joins)', ...relLines].join('\n');
}

/** Stage 4a — generate one read-only SELECT, then validate it (not optional). */
export async function generateSql(opts: {
  llm: LlmAdapter;
  model: string;
  cfg: QueryBotConfig;
  userRequest: string;
  plan: QueryPlan;
  retrieved: RetrievalResult;
  conversation?: ChatMessage[];
}): Promise<string> {
  const { cfg } = opts;
  const examples = opts.retrieved.examples
    .slice(0, cfg.retrieval.maxExamples)
    .map((e) => `-- ${e.id}\n${e.sql.replace(/;\s*$/, '')};`)
    .join('\n\n');

  const system: ChatMessage = {
    role: 'system',
    content: [
      `ROLE: SQL_GENERATOR. You generate safe, read-only ${cfg.dialect} SELECT queries for large datasets.`,
      'Return ONLY SQL inside a single ```sql fenced block ending with a semicolon.',
      'Never use SELECT *. Use explicit JOIN ... ON (no comma joins). Do not copy literal values from examples (style only).',
      'Prefer sargable time filters (>= and <). Follow the plan exactly; never add tables/columns outside the retrieved set.',
    ].join('\n'),
  };
  const user: ChatMessage = {
    role: 'user',
    content: [
      `Question: ${opts.userRequest}`,
      '',
      'Approved plan (authoritative):',
      JSON.stringify(opts.plan, null, 2),
      '',
      schemaContext(opts.retrieved, cfg.retrieval.maxColumnsPerTable),
      ...(examples ? ['', 'Style-only examples:', examples] : []),
      '',
      'Generate one query. Include a safe LIMIT unless the plan marks an unbounded export.',
    ].join('\n'),
  };

  const convo = (opts.conversation || []).filter((m) => m.role !== 'system');
  const res = await opts.llm.chat({ model: opts.model, messages: [system, ...convo, user] });

  const fence = res.content.match(/```sql\s*([\s\S]*?)```/i);
  let sql = (fence ? fence[1] : res.content).trim();
  sql = sql.replace(/;\s*$/, '') + ';';
  return validateSql({ sql, plan: opts.plan, retrieved: opts.retrieved, cfg });
}
