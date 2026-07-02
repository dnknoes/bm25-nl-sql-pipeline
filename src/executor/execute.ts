import type { DbAdapter, QueryBotConfig } from '../types';

export interface ExecutionResult {
  rows: Record<string, unknown>[];
}

/**
 * Final stage: run already-validated + guarded SQL through the injected DB
 * adapter. Owns no connection/pool lifecycle (dependency inversion).
 * Ordering contract: validate -> explainAndGuard -> executeQuery.
 */
export async function executeQuery(opts: { db: DbAdapter; cfg: QueryBotConfig; sql: string }): Promise<ExecutionResult> {
  const { rows } = await opts.db.query<Record<string, unknown>>({
    sql: opts.sql,
    timeoutMs: opts.cfg.policy.executionTimeoutMs,
  });
  return { rows };
}
