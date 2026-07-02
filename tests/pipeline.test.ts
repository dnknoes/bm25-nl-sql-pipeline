import { promises as fs } from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';

import { buildBm25Index, scoreBm25 } from '../src/retrieval/bm25';
import { tokenize } from '../src/retrieval/tokenize';
import { validateSql } from '../src/sql/validate';
import { buildOfflinePipeline } from '../src/runtime/runPipeline';
import { SYNTHETIC_DATA_DICTIONARY } from '../src/metadata/syntheticMetadata';
import type { QueryBotConfig, QueryPlan, RetrievalResult } from '../src/types';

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
