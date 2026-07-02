import { promises as fs } from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';

import { buildBm25Index, scoreBm25 } from '../src/retrieval/bm25';
import { tokenize } from '../src/retrieval/tokenize';
import { validateSql } from '../src/sql/validate';
import { explainAndGuard } from '../src/guards/explainGuard';
import { buildOfflinePipeline } from '../src/runtime/runPipeline';
import { SYNTHETIC_DATA_DICTIONARY } from '../src/metadata/syntheticMetadata';
import type { DbAdapter, QueryBotConfig, QueryPlan, RetrievalResult } from '../src/types';

// --- tokenizer -------------------------------------------------------------

describe('tokenize', () => {
  it('keeps snake_case identifiers as one token and drops stopwords', () => {
    const t = tokenize('Show all tickets from demo_service_levels');
    expect(t).toContain('tickets');
    expect(t).toContain('demo_service_levels');
    expect(t).not.toContain('show');
    expect(t).not.toContain('all');
  });
});

// --- BM25 ------------------------------------------------------------------

describe('BM25', () => {
  it('ranks the lexically relevant document highest', () => {
    const idx = buildBm25Index([
      { id: 'a', text: 'support tickets status priority created resolved' },
      { id: 'b', text: 'customers who open tickets' },
      { id: 'c', text: 'sla targets in minutes per priority' },
    ]);
    const scores = scoreBm25(idx, 'sla priority target');
    const ranked = [...scores.entries()].sort((x, y) => y[1] - x[1]);
    expect(ranked[0][0]).toBe('c');
  });
});

// --- static SQL validator --------------------------------------------------

const RETRIEVED: RetrievalResult = {
  tables: SYNTHETIC_DATA_DICTIONARY.tables,
  columns: SYNTHETIC_DATA_DICTIONARY.columns,
  relationships: SYNTHETIC_DATA_DICTIONARY.relationships,
  examples: [],
};

function cfg(): QueryBotConfig {
  return {
    model: 'mock',
    dialect: 'mysql',
    metadataDir: '',
    examplesFile: '',
    retrieval: { maxTables: 12, maxExamples: 6, maxColumnsPerTable: 20 },
    policy: {
      defaultLimit: 100,
      hardMaxLimit: 1000,
      requireTimeWindowByDefault: true,
      explainMaxRows: 5_000_000,
      executionTimeoutMs: 300_000,
    },
  };
}

const PLAN: QueryPlan = {
  intent: 'x',
  metrics: [],
  dimensions: [],
  time_window: 'last 7 days',
  grain: 'day',
  filters: [],
  tables: ['demo_tickets'],
  join_path: [],
  risk_level: 'low',
};

describe('validateSql', () => {
  it('rejects writes', () => {
    expect(() =>
      validateSql({ sql: "DELETE FROM demo_tickets WHERE status='resolved';", plan: PLAN, retrieved: RETRIEVED, cfg: cfg() }),
    ).toThrow();
  });

  it('rejects SELECT *', () => {
    expect(() =>
      validateSql({ sql: 'SELECT * FROM demo_tickets WHERE created_at > NOW();', plan: PLAN, retrieved: RETRIEVED, cfg: cfg() }),
    ).toThrow(/SELECT \*/);
  });

  it('rejects unknown tables', () => {
    expect(() =>
      validateSql({ sql: 'SELECT x FROM not_a_table WHERE created_at > NOW();', plan: PLAN, retrieved: RETRIEVED, cfg: cfg() }),
    ).toThrow(/unknown table/);
  });

  it('rejects a JOIN without ON', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t JOIN demo_teams tm WHERE t.created_at > NOW();',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/JOIN without an ON/);
  });

  it('injects a LIMIT when missing', () => {
    const out = validateSql({
      sql: 'SELECT t.ticket_id FROM demo_tickets t WHERE t.created_at > NOW();',
      plan: PLAN,
      retrieved: RETRIEVED,
      cfg: cfg(),
    });
    expect(out).toMatch(/LIMIT 100;/);
  });

  it('clamps a LIMIT above the hard maximum', () => {
    const out = validateSql({
      sql: 'SELECT t.ticket_id FROM demo_tickets t WHERE t.created_at > NOW() LIMIT 999999;',
      plan: PLAN,
      retrieved: RETRIEVED,
      cfg: cfg(),
    });
    expect(out).toMatch(/LIMIT 1000/);
  });

  // --- SELECT star (qualified) ---
  it('rejects a qualified alias.* star', () => {
    expect(() =>
      validateSql({ sql: 'SELECT t.* FROM demo_tickets t WHERE t.created_at > NOW() LIMIT 100;', plan: PLAN, retrieved: RETRIEVED, cfg: cfg() }),
    ).toThrow(/qualified SELECT/);
  });

  it('rejects a backtick-qualified star', () => {
    expect(() =>
      validateSql({ sql: 'SELECT `t`.* FROM demo_tickets t WHERE t.created_at > NOW() LIMIT 100;', plan: PLAN, retrieved: RETRIEVED, cfg: cfg() }),
    ).toThrow(/qualified SELECT/);
  });

  // --- implicit / cartesian joins ---
  it('rejects an implicit comma join', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t, demo_teams tm WHERE t.created_at > NOW() LIMIT 100;',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/implicit comma joins/);
  });

  it('rejects ON 1=1 (constant join condition)', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t JOIN demo_teams tm ON 1=1 WHERE t.created_at > NOW() LIMIT 100;',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/constant \(numeric/);
  });

  it('rejects ON TRUE (always-true join condition)', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t JOIN demo_teams tm ON TRUE WHERE t.created_at > NOW() LIMIT 100;',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/always-true/);
  });

  it('rejects ON 2=2 (constant join condition)', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t JOIN demo_teams tm ON 2=2 WHERE t.created_at > NOW() LIMIT 100;',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/constant \(numeric/);
  });

  it('rejects a self-referential ON condition', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t JOIN demo_teams tm ON tm.team_id = tm.team_id WHERE t.created_at > NOW() LIMIT 100;',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/self-referential/);
  });

  it('accepts a valid FK-style JOIN ... ON', () => {
    const out = validateSql({
      sql: 'SELECT t.ticket_id, tm.team_name FROM demo_tickets t JOIN demo_teams tm ON t.team_id = tm.team_id WHERE t.created_at > NOW() LIMIT 25;',
      plan: PLAN,
      retrieved: RETRIEVED,
      cfg: cfg(),
    });
    expect(out).toMatch(/LIMIT 25/);
  });

  // --- single-statement (string-literal aware) ---
  it('accepts a semicolon inside a string literal', () => {
    const out = validateSql({
      sql: "SELECT t.ticket_id FROM demo_tickets t WHERE t.status = 'a;b' AND t.created_at > NOW() LIMIT 100;",
      plan: PLAN,
      retrieved: RETRIEVED,
      cfg: cfg(),
    });
    expect(out).toMatch(/LIMIT 100/);
  });

  it('rejects two real statements', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t WHERE t.created_at > NOW() LIMIT 100; DROP TABLE demo_tickets;',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/single statement/);
  });

  // --- SQL comments ---
  it('does not false-reject on a benign trailing comment', () => {
    const out = validateSql({
      sql: 'SELECT t.ticket_id FROM demo_tickets t WHERE t.created_at > NOW() LIMIT 100 -- delete drop truncate',
      plan: PLAN,
      retrieved: RETRIEVED,
      cfg: cfg(),
    });
    expect(out).toMatch(/LIMIT 100/);
  });

  // --- LIMIT edge cases ---
  it('rejects MySQL LIMIT offset,count syntax', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t WHERE t.created_at > NOW() LIMIT 5, 100000;',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/offset,count/);
  });

  it('rejects multiple LIMIT clauses', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t WHERE t.created_at > NOW() LIMIT 100 LIMIT 200;',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/multiple LIMIT/);
  });

  it('rejects a non-numeric LIMIT', () => {
    expect(() =>
      validateSql({
        sql: 'SELECT t.ticket_id FROM demo_tickets t WHERE t.created_at > NOW() LIMIT abc;',
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/non-negative integer/);
  });

  it('clamps the count in LIMIT n OFFSET m', () => {
    const out = validateSql({
      sql: 'SELECT t.ticket_id FROM demo_tickets t WHERE t.created_at > NOW() LIMIT 999999 OFFSET 20;',
      plan: PLAN,
      retrieved: RETRIEVED,
      cfg: cfg(),
    });
    expect(out).toMatch(/LIMIT 1000 OFFSET 20/i);
  });

  // --- time-window: temporal predicate required for high-volume/event tables ---
  it('rejects a high-volume/event table query with no time predicate', () => {
    expect(() =>
      validateSql({
        sql: "SELECT e.event_id FROM demo_ticket_events e WHERE e.event_type = 'open' LIMIT 100;",
        plan: PLAN,
        retrieved: RETRIEVED,
        cfg: cfg(),
      }),
    ).toThrow(/time predicate/);
  });

  it('accepts a high-volume/event table query with a temporal predicate', () => {
    const out = validateSql({
      sql: 'SELECT e.event_id FROM demo_ticket_events e WHERE e.event_timestamp >= CURRENT_DATE - INTERVAL 30 DAY LIMIT 100;',
      plan: PLAN,
      retrieved: RETRIEVED,
      cfg: cfg(),
    });
    expect(out).toMatch(/LIMIT 100/);
  });

  it('accepts a low-volume table with a non-temporal WHERE', () => {
    const out = validateSql({
      sql: "SELECT tm.team_name FROM demo_teams tm WHERE tm.team_name = 'Alpha' LIMIT 25;",
      plan: PLAN,
      retrieved: RETRIEVED,
      cfg: cfg(),
    });
    expect(out).toMatch(/LIMIT 25/);
  });
});

// --- EXPLAIN row-budget guard ----------------------------------------------

function explainDb(rows: Record<string, unknown>[]): DbAdapter {
  return { async query<T = Record<string, unknown>>() { return { rows: rows as T[] }; } };
}

describe('explainAndGuard', () => {
  it('passes a single-table estimate below the budget', async () => {
    const info = await explainAndGuard({ db: explainDb([{ rows: 1000 }]), cfg: cfg(), sql: 'SELECT 1 FROM demo_tickets;' });
    expect(info.estimatedRows).toBe(1000);
  });

  it('rejects a single-table estimate above the budget', async () => {
    await expect(
      explainAndGuard({ db: explainDb([{ rows: 6_000_000 }]), cfg: cfg(), sql: 'SELECT 1 FROM demo_tickets;' }),
    ).rejects.toThrow(/exceeds max/);
  });

  it('rejects join fan-out where the PRODUCT exceeds the budget (sum would not)', async () => {
    // 3000 + 3000 = 6000 (would pass a summing guard); 3000 * 3000 = 9,000,000 > 5,000,000.
    await expect(
      explainAndGuard({ db: explainDb([{ rows: 3000 }, { rows: 3000 }]), cfg: cfg(), sql: 'SELECT 1 FROM a JOIN b;' }),
    ).rejects.toThrow(/exceeds max/);
  });

  it('fails closed on an empty-string estimate', async () => {
    await expect(
      explainAndGuard({ db: explainDb([{ rows: '' }]), cfg: cfg(), sql: 'SELECT 1 FROM demo_tickets;' }),
    ).rejects.toThrow(/unable to estimate/);
  });

  it('fails closed when no numeric estimate is present', async () => {
    await expect(
      explainAndGuard({ db: explainDb([{ id: 1, note: 'no rows column' }]), cfg: cfg(), sql: 'SELECT 1 FROM demo_tickets;' }),
    ).rejects.toThrow(/unable to estimate/);
  });
});

// --- end-to-end offline pipeline ------------------------------------------

describe('offline pipeline', () => {
  it('produces a validated read-only SELECT for a normal question', async () => {
    const bot = buildOfflinePipeline();
    const res = await bot.run({ userRequest: 'Which support teams resolved the most tickets this month' });
    expect(res.sql).toMatch(/^SELECT/i);
    expect(res.sql).toMatch(/\bdemo_tickets\b/);
    expect(res.sql).toMatch(/\bdemo_teams\b/);
    expect(res.rows.length).toBeGreaterThan(0);
    expect(res.csv.split('\n')[0]).toContain('team_name');
  });

  it('rejects a write request', async () => {
    const bot = buildOfflinePipeline();
    await expect(bot.run({ userRequest: 'Delete all resolved tickets' })).rejects.toThrow();
  });
});

// --- golden cases ----------------------------------------------------------

describe('golden cases', () => {
  it('all golden cases meet their expected outcome', async () => {
    const file = path.resolve(process.cwd(), 'examples', 'synthetic-queries', 'golden_cases.json');
    const cases: {
      id: string;
      userRequest: string;
      expect: 'sql' | 'reject';
      mustContainTables?: string[];
    }[] = JSON.parse(await fs.readFile(file, 'utf8'));
    const bot = buildOfflinePipeline();

    for (const c of cases) {
      let actual: 'sql' | 'reject' = 'reject';
      let sql = '';
      try {
        const res = await bot.run({ userRequest: c.userRequest });
        actual = 'sql';
        sql = res.sql;
      } catch {
        actual = 'reject';
      }
      expect(actual, `case ${c.id}`).toBe(c.expect);
      for (const t of c.mustContainTables ?? []) {
        expect(sql, `case ${c.id} table ${t}`).toMatch(new RegExp(`\\b${t}\\b`, 'i'));
      }
    }
  });
});
