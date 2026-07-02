import type { DbAdapter, ExplainInfo, QueryBotConfig } from '../types';

/**
 * Pre-execution safety gate. Runs EXPLAIN and estimates the rows a nested-loop
 * plan would examine. MySQL EXPLAIN reports a per-table `rows` estimate; the
 * work of joining them scales with the PRODUCT of those estimates, not the sum,
 * so we multiply (with an overflow clamp) to conservatively catch join fan-out.
 *
 * Fail-closed on unknown cost: if EXPLAIN yields no parseable numeric estimate
 * (empty string, null, or non-numeric), we refuse to run rather than guess.
 * (Note: JS `Number('')` is 0, so empty/whitespace values are explicitly treated
 * as unknown, not as a real 0-row estimate.)
 */
export async function explainAndGuard(opts: { db: DbAdapter; cfg: QueryBotConfig; sql: string }): Promise<ExplainInfo> {
  const explainSql = `EXPLAIN ${opts.sql.replace(/;\s*$/, '')};`;
  const timeoutMs = Math.min(60_000, opts.cfg.policy.executionTimeoutMs);
  const { rows } = await opts.db.query({ sql: explainSql, timeoutMs });

  const estimates: number[] = [];
  for (const r of rows as any[]) {
    const raw = (r as any)?.rows;
    let n: number;
    if (typeof raw === 'number') n = raw;
    else if (typeof raw === 'string' && raw.trim() !== '') n = Number(raw);
    else n = NaN; // null / undefined / empty string / non-numeric => unknown
    if (Number.isFinite(n)) estimates.push(n);
  }

  if (estimates.length === 0) {
    throw new Error('unable to estimate query cost from EXPLAIN (no numeric row estimates); refusing to run (fail-closed)');
  }

  // Conservative fan-out proxy: product of per-table estimates, overflow-clamped.
  let estimatedRows = 1;
  for (const n of estimates) {
    estimatedRows *= Math.max(n, 1);
    if (estimatedRows > Number.MAX_SAFE_INTEGER) {
      estimatedRows = Number.MAX_SAFE_INTEGER;
      break;
    }
  }

  if (estimatedRows > opts.cfg.policy.explainMaxRows) {
    throw new Error(
      `estimated ${estimatedRows} rows examined (product of ${estimates.length} per-table estimate(s)) exceeds max ${opts.cfg.policy.explainMaxRows}; add filters, a time window, or reduce scope`,
    );
  }
  return { explainRows: rows, estimatedRows };
}
