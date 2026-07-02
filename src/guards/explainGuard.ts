import type { DbAdapter, ExplainInfo, QueryBotConfig } from '../types';

/**
 * Pre-execution safety gate: run EXPLAIN, best-effort sum the estimated rows
 * scanned, and reject queries whose estimate exceeds the configured budget.
 * Fail-open on unknown/unparseable estimates (documented leniency).
 */
export async function explainAndGuard(opts: { db: DbAdapter; cfg: QueryBotConfig; sql: string }): Promise<ExplainInfo> {
  const explainSql = `EXPLAIN ${opts.sql.replace(/;\s*$/, '')};`;
  const timeoutMs = Math.min(60_000, opts.cfg.policy.executionTimeoutMs);
  const { rows } = await opts.db.query({ sql: explainSql, timeoutMs });

  let sum = 0;
  let seen = false;
  for (const r of rows as any[]) {
    const n = Number((r as any)?.rows);
    if (Number.isFinite(n)) {
      sum += n;
      seen = true;
    }
  }
  const estimatedRows = seen ? sum : null;
  if (estimatedRows != null && estimatedRows > opts.cfg.policy.explainMaxRows) {
    throw new Error(
      `estimated ${estimatedRows} rows scanned exceeds max ${opts.cfg.policy.explainMaxRows}; add filters, a time window, or reduce scope`,
    );
  }
  return { explainRows: rows, estimatedRows };
}
