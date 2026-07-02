// Deterministic, dependency-free tokenizer shared by all BM25 indexers.
// Keeps underscores so snake_case identifiers survive as one token.

const STOPWORDS = new Set<string>([
  // generic English function words
  'a', 'an', 'the', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'with', 'by',
  'from', 'is', 'are', 'was', 'were', 'be', 'been', 'as', 'at',
  // generic query-command noise words
  'show', 'get', 'give', 'pull', 'find', 'list', 'all', 'any', 'some',
  'data', 'table', 'tables', 'column', 'columns', 'query', 'sql',
]);

/** Normalize free text into a stable, ordered list of terms. */
export function tokenize(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}
