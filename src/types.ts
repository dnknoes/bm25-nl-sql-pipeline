// Shared contracts for the BM25 NL-to-SQL pipeline.
// Synthetic portfolio showcase — all schema/data is fictional.

export type RiskLevel = 'low' | 'medium' | 'high';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Strict structured plan the planner LLM must emit (never raw SQL). */
export interface QueryPlan {
  intent: string;
  metrics: string[];
  dimensions: string[];
  time_window: string;
  grain: string;
  filters: string[];
  tables: string[];
  join_path: string[];
  risk_level: RiskLevel;
}

// ---- Data dictionary (normalized, flat arrays) ------------------------------

export interface DataDictionaryTable {
  schema: string;
  name: string;
  engine?: string;
  tableComment?: string;
  approxRowCount?: number;
}

export interface DataDictionaryColumn {
  schema: string;
  table: string;
  name: string;
  ordinalPosition: number;
  dataType: string;
  columnType?: string;
  isNullable: boolean;
  columnDefault?: string | null;
  columnComment?: string;
}

export interface Relationship {
  kind: 'foreign_key' | 'inferred';
  from: { schema: string; table: string; column: string };
  to: { schema: string; table: string; column: string };
  constraintName?: string;
  /** 0..1 — foreign keys score 1.0; inferred (name-convention) score lower. */
  confidence: number;
  reason: string;
}

export interface DataDictionary {
  tables: DataDictionaryTable[];
  columns: DataDictionaryColumn[];
  relationships: Relationship[];
}

export interface RetrievalResult {
  tables: DataDictionaryTable[];
  columns: DataDictionaryColumn[];
  relationships: Relationship[];
  examples: { id: string; sql: string; score: number }[];
}

// ---- Injected adapters (driver-agnostic) -----------------------------------

export interface LlmAdapter {
  chat(req: { model: string; messages: ChatMessage[] }): Promise<{ content: string }>;
}

export interface DbAdapter {
  query<T = Record<string, unknown>>(req: { sql: string; timeoutMs?: number }): Promise<{ rows: T[] }>;
}

// ---- Config + request/response ---------------------------------------------

export interface QueryBotConfig {
  model: string;
  dialect: string;
  metadataDir: string;
  examplesFile: string;
  retrieval: {
    maxTables: number;
    maxExamples: number;
    maxColumnsPerTable: number;
  };
  policy: {
    defaultLimit: number;
    hardMaxLimit: number;
    requireTimeWindowByDefault: boolean;
    explainMaxRows: number;
    executionTimeoutMs: number;
  };
}

export interface QueryBotRequest {
  userRequest: string;
  conversation?: ChatMessage[];
}

export interface ExplainInfo {
  explainRows: unknown[];
  estimatedRows: number | null;
}

export interface QueryBotResponse {
  plan: QueryPlan;
  sql: string;
  explain?: ExplainInfo;
  rows: Record<string, unknown>[];
  summary: string;
  csv: string;
}
