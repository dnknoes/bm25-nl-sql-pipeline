import { tokenize } from './tokenize';

// Self-contained BM25 lexical ranker. Standard parameters; smoothed IDF that
// stays non-negative. No external dependencies beyond the local tokenizer.

const K1 = 1.2;
const B = 0.75;

export interface Doc {
  id: string;
  text: string;
}

export interface Bm25Index {
  docs: Doc[];
  avgdl: number;
  df: Map<string, number>;
  tf: Map<string, Map<string, number>>;
  dl: Map<string, number>;
}

export function buildBm25Index(docs: Doc[]): Bm25Index {
  const df = new Map<string, number>();
  const tf = new Map<string, Map<string, number>>();
  const dl = new Map<string, number>();
  let totalLen = 0;

  for (const doc of docs) {
    const terms = tokenize(doc.text);
    totalLen += terms.length;
    dl.set(doc.id, terms.length);

    const seen = new Set<string>();
    for (const term of terms) {
      let posting = tf.get(term);
      if (!posting) {
        posting = new Map<string, number>();
        tf.set(term, posting);
      }
      posting.set(doc.id, (posting.get(doc.id) || 0) + 1);
      if (!seen.has(term)) {
        seen.add(term);
        df.set(term, (df.get(term) || 0) + 1);
      }
    }
  }

  return { docs, avgdl: docs.length ? totalLen / docs.length : 0, df, tf, dl };
}

/** Score a query against the index. Returns docId -> additive BM25 score. */
export function scoreBm25(index: Bm25Index, query: string): Map<string, number> {
  const scores = new Map<string, number>();
  const qTerms = tokenize(query);
  const N = index.docs.length;

  for (const term of qTerms) {
    const df = index.df.get(term) || 0;
    if (df === 0) continue;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    const posting = index.tf.get(term);
    if (!posting) continue;
    for (const [docId, f] of posting) {
      const dl = index.dl.get(docId) || 0;
      // denom is always > 0 here: f >= 1 (term is in this doc's posting) and K1 > 0.
      const denom = f + K1 * (1 - B + B * (dl / (index.avgdl || 1)));
      const termScore = idf * ((f * (K1 + 1)) / denom);
      scores.set(docId, (scores.get(docId) || 0) + termScore);
    }
  }
  return scores;
}
