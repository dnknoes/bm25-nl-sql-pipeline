import type { DataDictionaryTable, QueryBotConfig, QueryPlan, RetrievalResult } from '../types';

// Dependency-free, fail-safe static validator. These are regex/heuristic checks
// over a normalized query string — NOT a full SQL parser. The goal is a
// defense-in-depth guardrail for a synthetic showcase: reject-when-unsure,
// read-only, single-statement, no star, deliberate joins, known tables, a time
// predicate for high-volume tables, and a bounded LIMIT. Production hardening
// would use an AST parser, parameterization, strict read-only DB roles, and
// query observability instead of / in addition to this.
//
// Normalization (see `normalize`) blanks string literals AND strips SQL comments
// in a single length-preserving pass, so keywords/semicolons inside strings or
// comments can neither trigger a rule (false reject) nor hide one (bypass).

const READ_ONLY_START = /^\s*(with\b[\s\S]*\bselect\b|select\b|show\b|describe\b|explain\b)/i;
const FORBIDDEN =
  /\b(insert|update|delete|drop|truncate|alter|create|replace|grant|revoke|call|load)\b|\binto\s+outfile\b|\binto\s+dumpfile\b|\binfile\b/i;

// A table is "high volume / event-like" if it is large or clearly an event log.
// Such tables require a real time predicate (below). Threshold + name patterns
// are intentionally simple and documented in docs/sql-guardrails.md.
const HIGH_VOLUME_ROWCOUNT = 1000;
const TEMPORAL_COLUMNS = /\b(created_at|resolved_at|event_timestamp)\b/i;
const TEMPORAL_OPERATOR =
  /(>=|<=|<>|!=|>|<|\bbetween\b|\binterval\b|\bcurrent_date\b|\bcurrent_timestamp\b|\bnow\s*\(|\bdate_sub\b|\bdate_add\b|\bdate\s*\()/i;

/**
 * Blank string/double-quoted literals and strip -- / # / block comments in ONE
 * left-to-right, length-preserving pass. Length preservation keeps character
 * indices aligned with the original so LIMIT clamping can splice the original
 * safely. Delimiters/structure are kept; only literal/comment contents become
 * spaces.
 */
function normalize(sql: string): string {
  const out: string[] = [];
  const n = sql.length;
  let i = 0;
  let mode: 'normal' | 'sq' | 'dq' | 'line' | 'block' = 'normal';
  while (i < n) {
    const c = sql[i];
    const c2 = i + 1 < n ? sql[i + 1] : '';
    if (mode === 'normal') {
      if (c === "'") { mode = 'sq'; out.push("'"); i++; continue; }
      if (c === '"') { mode = 'dq'; out.push('"'); i++; continue; }
      if (c === '`') { out.push(' '); i++; continue; } // drop backtick quoting
      if (c === '-' && c2 === '-') { mode = 'line'; out.push('  '); i += 2; continue; }
      if (c === '#') { mode = 'line'; out.push(' '); i++; continue; }
      if (c === '/' && c2 === '*') { mode = 'block'; out.push('  '); i += 2; continue; }
      out.push(c); i++; continue;
    }
    if (mode === 'sq') {
      if (c === "'" && c2 === "'") { out.push('  '); i += 2; continue; } // escaped ''
      if (c === "'") { mode = 'normal'; out.push("'"); i++; continue; }
      out.push(c === '\n' ? '\n' : ' '); i++; continue;
    }
    if (mode === 'dq') {
      if (c === '"' && c2 === '"') { out.push('  '); i += 2; continue; }
      if (c === '"') { mode = 'normal'; out.push('"'); i++; continue; }
      out.push(c === '\n' ? '\n' : ' '); i++; continue;
    }
    if (mode === 'line') {
      if (c === '\n') { mode = 'normal'; out.push('\n'); i++; continue; }
      out.push(' '); i++; continue;
    }
    // block comment
    if (c === '*' && c2 === '/') { mode = 'normal'; out.push('  '); i += 2; continue; }
    out.push(c === '\n' ? '\n' : ' '); i++; continue;
  }
  return out.join('');
}

function ensureSingleStatement(s: string): void {
  const t = s.trim();
  const semis = (t.match(/;/g) || []).length;
  if (semis > 1 || (semis === 1 && !t.endsWith(';'))) throw new Error('only a single statement is allowed');
}

function ensureNoSelectStar(s: string): void {
  if (/\bselect\s+\*/i.test(s)) throw new Error('SELECT * is not allowed');
  if (/[A-Za-z_][A-Za-z0-9_]*\s*\.\s*\*/.test(s)) throw new Error('qualified SELECT alias.* is not allowed');
}

/** Reject implicit comma joins (a top-level comma in the FROM table list). */
function ensureNoImplicitJoin(s: string): void {
  const fm = /\bfrom\b/i.exec(s);
  if (!fm) return;
  const rest = s.slice(fm.index + 4);
  const stop = rest.search(/\b(where|group|having|order|limit|union|join|inner|left|right|full|cross|on)\b/i);
  let region = stop >= 0 ? rest.slice(0, stop) : rest;
  let prev: string;
  do { prev = region; region = region.replace(/\([^()]*\)/g, ' '); } while (region !== prev);
  if (region.includes(',')) throw new Error('implicit comma joins are not allowed; use explicit JOIN ... ON');
}

function ensureJoinHasOn(s: string): void {
  if (/\bjoin\b/i.test(s) && !/\bon\b/i.test(s)) throw new Error('JOIN without an ON clause is not allowed');
}

/** Reject always-true / constant / self-referential JOIN conditions (cartesian). */
function ensureNoCartesian(s: string): void {
  if (/\bon\s+(true|false)\b/i.test(s)) throw new Error('always-true/false JOIN condition is not allowed');
  if (/\bon\s+\d+\s*=\s*\d+/i.test(s)) throw new Error('constant (numeric literal) JOIN condition is not allowed');
  if (/\bon\s+'[^']*'\s*=\s*'[^']*'/i.test(s)) throw new Error('constant (string literal) JOIN condition is not allowed');
  const m = /\bon\s+([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*([A-Za-z_][A-Za-z0-9_.]*)/i.exec(s);
  if (m && m[1].toLowerCase() === m[2].toLowerCase()) throw new Error('self-referential JOIN condition is not allowed');
}

function referencedTableNames(s: string): string[] {
  const names: string[] = [];
  const re = /\b(?:from|join)\s+([A-Za-z_][A-Za-z0-9_.]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) names.push(m[1].split('.').pop()!.toLowerCase());
  return names;
}

function ensureKnownTables(s: string, retrieved: RetrievalResult): void {
  const known = new Set(retrieved.tables.map((t) => t.name.toLowerCase()));
  for (const bare of referencedTableNames(s)) {
    if (!known.has(bare)) throw new Error(`unknown table not in retrieved set: ${bare}`);
  }
}

function isHighVolume(t: DataDictionaryTable): boolean {
  const big = (t.approxRowCount ?? 0) >= HIGH_VOLUME_ROWCOUNT;
  const eventLike = /(_events?|_logs?|_history|_audit|_journal)$/i.test(t.name);
  return big || eventLike;
}

/**
 * Policy: every query must be filtered (have a WHERE). Additionally, any query
 * touching a high-volume/event table must include a real time predicate on a
 * temporal column (created_at / resolved_at / event_timestamp) — not merely a
 * WHERE. A plan may opt out via time_window ("all time" / "no time filter").
 */
function enforceTimeWindow(s: string, plan: QueryPlan, cfg: QueryBotConfig, retrieved: RetrievalResult): void {
  if (!cfg.policy.requireTimeWindowByDefault) return;
  if (/no\s*time\s*filter|all\s*time|no\s*date/i.test(plan.time_window || '')) return;
  if (!/\bwhere\b/i.test(s)) throw new Error('a WHERE clause is required by policy (unfiltered scans are not allowed)');

  const refs = new Set(referencedTableNames(s));
  const highVolume = retrieved.tables.filter((t) => refs.has(t.name.toLowerCase()) && isHighVolume(t));
  if (highVolume.length === 0) return; // a WHERE alone suffices for low-volume tables

  const wm = /\bwhere\b/i.exec(s)!;
  const afterWhere = s.slice(wm.index + 5);
  const stop = afterWhere.search(/\b(group|having|order|limit|union)\b/i);
  const where = stop >= 0 ? afterWhere.slice(0, stop) : afterWhere;
  if (!(TEMPORAL_COLUMNS.test(where) && TEMPORAL_OPERATOR.test(where))) {
    throw new Error(
      `a time predicate on a temporal column (created_at / resolved_at / event_timestamp) is required for high-volume/event tables: ${highVolume
        .map((t) => t.name)
        .join(', ')}`,
    );
  }
}

/** Splice a clamped count into the original SQL using the normalized-match index. */
function clampCount(original: string, matchIndex: number, matchText: string, countStr: string, hardMax: number): string {
  const start = matchIndex + matchText.lastIndexOf(countStr);
  return original.slice(0, start) + String(hardMax) + original.slice(start + countStr.length);
}

/**
 * Enforce a bounded LIMIT. Supports exactly one `LIMIT n` or `LIMIT n OFFSET m`
 * (clamping n to hardMaxLimit); injects the default when absent. Rejects
 * multiple LIMITs, the MySQL `LIMIT offset,count` form, and non-numeric LIMITs.
 */
function enforceLimit(original: string, s: string, plan: QueryPlan, cfg: QueryBotConfig): string {
  const occurrences = s.match(/\blimit\b/gi) || [];
  if (occurrences.length > 1) throw new Error('multiple LIMIT clauses are not allowed');

  const wantsUnbounded = /no\s*limit|unbounded|all\s*rows/i.test(`${plan.intent} ${plan.filters.join(' ')}`);
  if (occurrences.length === 0) {
    const n = wantsUnbounded ? cfg.policy.hardMaxLimit : cfg.policy.defaultLimit;
    return original.replace(/;?\s*$/, `\nLIMIT ${n};`);
  }

  if (/\blimit\s+\d+\s*,\s*\d+/i.test(s)) {
    throw new Error('LIMIT offset,count syntax is not supported; use LIMIT n [OFFSET m]');
  }

  const offForm = /\blimit\s+(\d+)\s+offset\s+(\d+)/i.exec(s);
  if (offForm) {
    const n = Number(offForm[1]);
    return n > cfg.policy.hardMaxLimit
      ? clampCount(original, offForm.index, offForm[0], offForm[1], cfg.policy.hardMaxLimit)
      : original;
  }

  const plain = /\blimit\s+(\d+)/i.exec(s);
  if (plain) {
    const n = Number(plain[1]);
    return n > cfg.policy.hardMaxLimit
      ? clampCount(original, plain.index, plain[0], plain[1], cfg.policy.hardMaxLimit)
      : original;
  }

  throw new Error('LIMIT must be a non-negative integer');
}

/** Stage 4b — validate + normalize, or throw. Returns possibly LIMIT-adjusted SQL. */
export function validateSql(opts: { sql: string; plan: QueryPlan; retrieved: RetrievalResult; cfg: QueryBotConfig }): string {
  const original = opts.sql.trim();
  const s = normalize(original);

  ensureSingleStatement(s);
  if (!READ_ONLY_START.test(s)) {
    throw new Error('read-only queries only (must start with SELECT / WITH / SHOW / DESCRIBE / EXPLAIN)');
  }
  const forbidden = s.match(FORBIDDEN);
  if (forbidden) throw new Error(`forbidden statement keyword: ${forbidden[0]}`);

  ensureNoSelectStar(s);
  ensureNoImplicitJoin(s);
  ensureJoinHasOn(s);
  ensureNoCartesian(s);
  ensureKnownTables(s, opts.retrieved);
  enforceTimeWindow(s, opts.plan, opts.cfg, opts.retrieved);

  return enforceLimit(original, s, opts.plan, opts.cfg);
}
