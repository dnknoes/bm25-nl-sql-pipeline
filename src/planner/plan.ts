import type { ChatMessage, LlmAdapter, QueryPlan, RetrievalResult, RiskLevel } from '../types';

const RISK: RiskLevel[] = ['low', 'medium', 'high'];

/** Find the first balanced-ish JSON object in model text and parse it. */
export function extractFirstJsonObject(text: string): any {
  const s = String(text ?? '');
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first < 0 || last <= first) throw new Error('planner: no JSON object found in model output');
  return JSON.parse(s.slice(first, last + 1));
}

/** Strictly validate/normalize a raw object into a typed QueryPlan (throws). */
export function validatePlan(plan: any): QueryPlan {
  const required = ['intent', 'metrics', 'dimensions', 'time_window', 'grain', 'filters', 'tables', 'join_path', 'risk_level'];
  for (const k of required) if (!(k in plan)) throw new Error(`plan missing field: ${k}`);
  for (const k of ['metrics', 'dimensions', 'filters', 'tables', 'join_path']) {
    if (!Array.isArray(plan[k])) throw new Error(`plan.${k} must be an array`);
  }
  if (!RISK.includes(plan.risk_level)) throw new Error(`plan.risk_level invalid: ${plan.risk_level}`);
  const arr = (x: any[]): string[] => x.map((v) => String(v));
  return {
    intent: String(plan.intent || '').trim(),
    metrics: arr(plan.metrics),
    dimensions: arr(plan.dimensions),
    time_window: String(plan.time_window || '').trim(),
    grain: String(plan.grain || '').trim(),
    filters: arr(plan.filters),
    tables: arr(plan.tables),
    join_path: arr(plan.join_path),
    risk_level: plan.risk_level,
  };
}

function schemaHints(retrieved: RetrievalResult): string {
  const t = retrieved.tables.map((x) => `- ${x.schema}.${x.name} (~${x.approxRowCount ?? 'unknown'} rows)`).join('\n');
  const c = retrieved.columns.map((x) => `- ${x.schema}.${x.table}.${x.name} ${x.dataType}${x.isNullable ? '' : ' NOT NULL'}`).join('\n');
  const r = retrieved.relationships
    .map((x) => `- ${x.kind} ${x.from.table}.${x.from.column} -> ${x.to.table}.${x.to.column} (conf=${x.confidence})`)
    .join('\n');
  return [`Tables:\n${t}`, `Columns:\n${c}`, `Relationships (FK or inferred; use cautiously):\n${r}`].join('\n\n');
}

/** Stage 3 — produce a validated structured plan (gate before SQL generation). */
export async function planQuery(opts: {
  llm: LlmAdapter;
  model: string;
  userRequest: string;
  retrieved: RetrievalResult;
  conversation?: ChatMessage[];
  dialect?: string;
}): Promise<QueryPlan> {
  const dialect = opts.dialect || 'SQL';
  const system: ChatMessage = {
    role: 'system',
    content: [
      `ROLE: QUERY_PLANNER. You are a strict query planner for ${dialect}.`,
      'Return ONLY one JSON object, no markdown.',
      'Never invent tables/columns beyond those listed. If required info (time window, scope, metric definition) is missing, pick a safe default and raise risk_level.',
      'Always include a time window unless the user explicitly opts out.',
      'JSON schema: { "intent": string, "metrics": string[], "dimensions": string[], "time_window": string, "grain": string, "filters": string[], "tables": string[], "join_path": string[], "risk_level": "low"|"medium"|"high" }',
    ].join('\n'),
  };
  const user: ChatMessage = {
    role: 'user',
    content: [
      `Question: ${opts.userRequest}`,
      '',
      schemaHints(opts.retrieved),
      '',
      'Plan rules: tables must be a subset of the listed tables; join_path lists join edges like "A.col = B.col"; filters should include time filtering.',
    ].join('\n'),
  };
  const convo = (opts.conversation || []).filter((m) => m.role !== 'system');
  const res = await opts.llm.chat({ model: opts.model, messages: [system, ...convo, user] });
  return validatePlan(extractFirstJsonObject(res.content));
}
