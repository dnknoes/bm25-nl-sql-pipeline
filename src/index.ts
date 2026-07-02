import path from 'path';
import { defaultConfig } from './guards/policy';
import { readMetadata } from './metadata/readMetadata';
import { buildMetadataIndex, type MetadataIndex } from './retrieval/indexMetadata';
import { buildExampleIndex, type ExampleIndex } from './retrieval/indexExamples';
import { retrieve } from './retrieval/retrieve';
import { planQuery } from './planner/plan';
import { generateSql } from './sql/generate';
import { explainAndGuard } from './guards/explainGuard';
import { executeQuery } from './executor/execute';
import { summarize } from './summarizer/summarize';
import { toCsv } from './summarizer/toCsv';
import type {
  DataDictionary,
  DbAdapter,
  LlmAdapter,
  QueryBotConfig,
  QueryBotRequest,
  QueryBotResponse,
} from './types';

export * from './types';

export interface QueryBot {
  config: QueryBotConfig;
  run(req: QueryBotRequest): Promise<QueryBotResponse>;
}

function abs(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
}

function mergeConfig(overrides?: Partial<QueryBotConfig>): QueryBotConfig {
  const base = defaultConfig();
  const c = overrides || {};
  return {
    model: c.model || base.model,
    dialect: c.dialect || base.dialect,
    metadataDir: abs(c.metadataDir || base.metadataDir),
    examplesFile: abs(c.examplesFile || base.examplesFile),
    retrieval: { ...base.retrieval, ...(c.retrieval || {}) },
    policy: { ...base.policy, ...(c.policy || {}) },
  };
}

/**
 * Wire the pipeline together with injected LLM + DB adapters. The engine is
 * transport-agnostic: pass real adapters in production, or the offline mocks
 * (see runtime/runPipeline) for the deterministic showcase. Metadata + example
 * indexes are built once and cached per instance.
 *
 * run() throws on any hard failure (unretrievable schema, invalid plan, or a
 * query that fails validation — e.g. a write request). There is no clarify/ask
 * branch in this lexical pipeline; callers decide how to present a rejection.
 */
export function createQueryBot(deps: { llm: LlmAdapter; db: DbAdapter; config?: Partial<QueryBotConfig> }): QueryBot {
  const config = mergeConfig(deps.config);
  let cache: { dd: DataDictionary; metaIdx: MetadataIndex; exIdx: ExampleIndex } | null = null;

  async function ensureLoaded() {
    if (cache) return cache;
    const dd = await readMetadata(config.metadataDir);
    const metaIdx = buildMetadataIndex(dd);
    const exIdx = await buildExampleIndex(config.examplesFile);
    cache = { dd, metaIdx, exIdx };
    return cache;
  }

  async function run(req: QueryBotRequest): Promise<QueryBotResponse> {
    const { dd, metaIdx, exIdx } = await ensureLoaded();

    // 1. Retrieve a tight schema slice + similar examples (BM25).
    const retrieved = retrieve(dd, metaIdx, exIdx, config, req.userRequest);

    // 2. Plan (strict JSON contract; never raw SQL).
    const plan = await planQuery({
      llm: deps.llm,
      model: config.model,
      userRequest: req.userRequest,
      retrieved,
      conversation: req.conversation,
      dialect: config.dialect,
    });

    // 3. Generate + statically validate the SELECT (throws on unsafe SQL).
    const sql = await generateSql({
      llm: deps.llm,
      model: config.model,
      cfg: config,
      userRequest: req.userRequest,
      plan,
      retrieved,
      conversation: req.conversation,
    });

    // 4. Pre-execution EXPLAIN row-budget guard.
    const explain = await explainAndGuard({ db: deps.db, cfg: config, sql });

    // 5. Execute, then produce evidence-only summary + CSV.
    const { rows } = await executeQuery({ db: deps.db, cfg: config, sql });
    const summary = summarize(rows, sql);
    const csv = toCsv(rows);

    return { plan, sql, explain, rows, summary, csv };
  }

  return { config, run };
}
