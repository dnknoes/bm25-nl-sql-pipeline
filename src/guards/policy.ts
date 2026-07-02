import path from 'path';
import type { QueryBotConfig } from '../types';

function num(v: string | undefined, dflt: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

/**
 * Single source of truth for pipeline defaults. Conservative-by-default safety
 * policy; callers can override via createQueryBot({ config }). No secrets.
 */
export function defaultConfig(): QueryBotConfig {
  const cwd = process.cwd();
  return {
    model: process.env.LLM_MODEL || 'mock-planner',
    dialect: process.env.DIALECT || 'mysql',
    metadataDir: path.join(cwd, 'examples', 'synthetic-metadata'),
    examplesFile: path.join(cwd, 'examples', 'synthetic-metadata', 'examples.json'),
    retrieval: {
      maxTables: 12,
      maxExamples: 6,
      maxColumnsPerTable: 20,
    },
    policy: {
      defaultLimit: num(process.env.MAX_ROWS, 100),
      hardMaxLimit: 1000,
      requireTimeWindowByDefault: true,
      explainMaxRows: 5_000_000,
      executionTimeoutMs: 300_000,
    },
  };
}
