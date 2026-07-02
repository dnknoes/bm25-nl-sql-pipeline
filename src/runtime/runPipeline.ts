import { createQueryBot, type QueryBot } from '../index';
import { createMockLlm } from '../llm/mockLlm';
import { createMockDb } from '../db/mockDb';
import type { QueryBotConfig } from '../types';

/**
 * Build a fully OFFLINE pipeline: deterministic mock LLM + mock DB, reading the
 * synthetic fixtures under examples/synthetic-metadata. No network, no real
 * database, no API keys. Used by the demo script, the golden eval, and tests.
 */
export function buildOfflinePipeline(overrides?: Partial<QueryBotConfig>): QueryBot {
  return createQueryBot({
    llm: createMockLlm(),
    db: createMockDb(),
    config: overrides,
  });
}
