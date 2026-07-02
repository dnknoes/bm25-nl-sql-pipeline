import type { QueryBotConfig, QueryPlan, RetrievalResult } from '../types';

// Dependency-free, fail-safe static validator. Regex heuristics (not a parser);
// rejects by throwing when unsure. Enforces read-only, single-statement,
// no-SELECT-*, JOIN-has-ON, no-cartesian, known-tables, time-window; then
// injects/clamps LIMIT.

const READ_ONLY_START = /^\s*(with\b[\s\S]*\bselect\b|select\b|show\b|describe\b|explain\b)/i;
const FORBIDDEN = /\b(insert|update|delete|drop|truncate|alter|create|replace|grant|revoke|call|load)\b|\binto\s+outfile\b|\binto\s+dumpfile\b|\binfile\b/i;

function stripStrings(sql: string): string {
  return sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|\\.)*"/g, '""');
}

function ensureSingleStatement(sql: string): void {
  const t = sql.trim();
  const semis = (t.match(/;/g) || []).length;
  if (semis > 1 || (semis === 1 && !t.endsWith(';'))) throw new Error('only a single statement is allowed');
}
function ensureNoSelectStar(s: string): void {
  if (/\bselect\s+\*/i.test(s)) throw new Error('SELECT * is not allowed');
}
function ensureJoinHasOn(s: string): void {
  if (/\bjoin\b/i.test(s) && !/\bon\b/i.test(s)) throw new Error('JOIN without an ON clause is not allowed');
}
function ensureNoCartesian(s: string): void {
  if (/\bon\s+1\s*=\s*1\b/i.test(s)) throw new Error('cartesian join (ON 1=1) is not allowed');
}
function ensureKnownTables(s: string, retrieved: RetrievalResult): void {
  const known = new Set(retrieved.tables.map((t) => t.name.toLowerCase()));
  const re = /\b(?:from|join)\s+([A-Za-z0-9_.]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const bare = m[1].split('.').pop()!.toLowerCase();
    if (!known.has(bare)) throw new Error(`unknown table not in retrieved set: ${bare}`);
  }
}
function enforceTimeWindow(s: string, plan: QueryPlan, cfg: QueryBotConfig): void {
  if (!cfg.policy.requireTimeWindowByDefault) return;
  if (/no\s*time\s*filter|all\s*time|no\s*date/i.test(plan.time_window || '')) return;
  if (!/\bwhere\b/i.test(s)) throw new Error('a WHERE clause (time filter) is required by policy');
}
function enforceLimit(sql: string, plan: QueryPlan, cfg: QueryBotConfig): string {
  const stripped = stripStrings(sql);
  const wantsUnbounded = /no\s*limit|unbounded|all\s*rows/i.test(`${plan.intent} ${plan.filters.join(' ')}`);
  const m = stripped.match(/\blimit\s+(\d+)/i);
  if (!m) {
    const n = wantsUnbounded ? cfg.policy.hardMaxLimit : cfg.policy.defaultLimit;
    return sql.replace(/;?\s*$/, `\nLIMIT ${n};`);
  }
  const n = Number(m[1]);
  if (Number.isFinite(n) && n > cfg.policy.hardMaxLimit) {
    return sql.replace(/\blimit\s+\d+/i, `LIMIT ${cfg.policy.hardMaxLimit}`);
  }
  return sql;
}

/** Stage 4b — validate + normalize, or throw. Returns possibly LIMIT-adjusted SQL. */
export function validateSql(opts: { sql: string; plan: QueryPlan; retrieved: RetrievalResult; cfg: QueryBotConfig }): string {
  const sql = opts.sql.trim();
  ensureSingleStatement(sql);
  if (!READ_ONLY_START.test(sql)) {
    throw new Error('read-only queries only (must start with SELECT / WITH / SHOW / DESCRIBE / EXPLAIN)');
  }
  const stripped = stripStrings(sql);
  const forbidden = stripped.match(FORBIDDEN);
  if (forbidden) throw new Error(`forbidden statement keyword: ${forbidden[0]}`);
  ensureNoSelectStar(stripped);
  ensureJoinHasOn(stripped);
  ensureNoCartesian(stripped);
  ensureKnownTables(stripped, opts.retrieved);
  enforceTimeWindow(stripped, opts.plan, opts.cfg);
  return enforceLimit(sql, opts.plan, opts.cfg);
}
