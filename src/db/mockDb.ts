import type { DbAdapter } from '../types';

// Deterministic OFFLINE database adapter. Handles EXPLAIN (returns a small,
// safe row estimate) and SELECT (returns canned synthetic rows matched to the
// query shape). No real database, no connection, no execution of writes.

const CANNED_ROWS: { match: RegExp; rows: Record<string, unknown>[] }[] = [
  {
    match: /\bresolved_count\b/i,
    rows: [
      { team_name: 'Team Alpha', resolved_count: 42 },
      { team_name: 'Team Beta', resolved_count: 37 },
      { team_name: 'Team Gamma', resolved_count: 29 },
    ],
  },
  {
    match: /\bavg_resolution_minutes\b/i,
    rows: [
      { priority: 'high', avg_resolution_minutes: 118 },
      { priority: 'medium', avg_resolution_minutes: 305 },
      { priority: 'low', avg_resolution_minutes: 742 },
    ],
  },
  {
    match: /\bsla_minutes\b/i,
    rows: [
      { ticket_id: 1042, priority: 'high', created_at: '2026-06-01 09:00:00', resolved_at: '2026-06-01 12:30:00', sla_minutes: 60 },
      { ticket_id: 1088, priority: 'medium', created_at: '2026-06-02 08:00:00', resolved_at: '2026-06-02 20:00:00', sla_minutes: 240 },
    ],
  },
];

const DEFAULT_ROWS: Record<string, unknown>[] = [
  { ticket_id: 2001, status: 'open', priority: 'high', created_at: '2026-06-25 09:00:00' },
  { ticket_id: 2002, status: 'open', priority: 'high', created_at: '2026-06-25 11:30:00' },
];

export function createMockDb(): DbAdapter {
  return {
    async query<T = Record<string, unknown>>({ sql }: { sql: string; timeoutMs?: number }): Promise<{ rows: T[] }> {
      if (/^\s*explain\b/i.test(sql)) {
        // Small estimate — always well under the EXPLAIN row budget.
        return { rows: [{ rows: 500 } as unknown as T] };
      }
      const hit = CANNED_ROWS.find((c) => c.match.test(sql));
      return { rows: (hit ? hit.rows : DEFAULT_ROWS) as T[] };
    },
  };
}
