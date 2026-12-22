/**
 * Ranked search for `recall`: BM25 over individual lines (one note, rule or transcript turn each),
 * with light stemming, a few common synonyms and prefix matches. Zero dependencies.
 *
 * BM25 with k1 = 1.2 and b = 0.75; synonyms count at 0.7 and prefix matches at 0.5. Memory is a few
 * thousand lines of markdown, so there is no persistent index: each query scores everything in one pass.
 *
 * Ranking: documents that match more of the query's distinct terms always come first (a line with
 * "ledger" and "pool" beats one with "ledger" twice), then BM25, then the caller's weight (recency).
 */

const K1 = 1.2;
const B = 0.75;
const SYNONYM_WEIGHT = 0.7;
const PREFIX_WEIGHT = 0.5;

const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'were', 'be', 'it', 'its', 'this', 'that',
  'what', 'how', 'did', 'does', 'do', 'we', 'i', 'my', 'me', 'our', 'you', 'your', 'about', 'with', 'from', 'by', 'at', 'as',
]);

/** Stems already worked out: text repeats its words, and stemming them again was most of a search over every session. */
const STEMS = new Map<string, string>();

/** Light English stemmer: plurals, -ed, -ing, -ly and a few derivational endings. Same input, same stem, everywhere. */
export function stem(word: string): string {
  let s = STEMS.get(word);
  if (s === undefined) STEMS.set(word, (s = stemOf(word)));
  return s;
}

function stemOf(word: string): string {
  let w = word;
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) w = w.slice(0, -1);
  for (const suffix of ['ingly', 'edly', 'ing', 'ed']) {
    if (w.endsWith(suffix) && /[aeiouy]/.test(w.slice(0, -suffix.length)) && w.length - suffix.length >= 3) {
      w = w.slice(0, -suffix.length);
      // running → run, stopped → stop; but keep "ll"/"ss"/"zz" (installed → install).
      if (/([^aeiouslz])\1$/.test(w)) w = w.slice(0, -1);
      break;
    }
  }
  for (const [suffix, repl] of [
    ['ational', 'ate'], ['ization', 'ize'], ['isation', 'ize'], ['ation', 'ate'], ['ness', ''], ['ment', ''], ['ly', ''],
  ] as const) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 4) {
      w = w.slice(0, -suffix.length) + repl;
      break;
    }
  }
  // Drop a trailing silent e so "configure", "configured" and "configuring" meet at "configur".
  if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1);
  return w;
}

/** Words as typed, lowercased, before stemming. Splits on anything that isn't a letter or digit. */
export function words(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1);
}

export function tokenize(text: string): string[] {
  return words(text).filter((t) => !STOP.has(t)).map(stem);
}

/** Distinct query terms, stemmed, stop words removed. */
export function queryTerms(query: string): string[] {
  return [...new Set(tokenize(query))];
}

// Common abbreviations in engineering notes. Kept small: every group widens recall for everyone.
const SYNONYM_GROUPS = [
  ['auth', 'authentication', 'authn', 'login'],
  ['authz', 'authorization', 'permission'],
  ['db', 'database'],
  ['pg', 'postgres', 'postgresql'],
  ['k8s', 'kubernetes', 'kube'],
  ['config', 'configuration'],
  ['repo', 'repository'],
  ['env', 'environment'],
  ['deps', 'dependency'],
  ['perf', 'performance', 'latency'],
  ['prod', 'production'],
  ['ts', 'typescript'],
  ['js', 'javascript'],
  ['py', 'python'],
  ['err', 'error'],
  ['msg', 'message'],
  ['docs', 'documentation'],
  ['infra', 'infrastructure'],
  ['deploy', 'deployment'],
  ['test', 'testing'],
];

const SYNONYMS = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  const stems = [...new Set(group.map(stem))];
  for (const s of stems) SYNONYMS.set(s, [...new Set([...(SYNONYMS.get(s) ?? []), ...stems.filter((o) => o !== s)])]);
}

export interface Doc {
  text: string;
  /** Multiplies the score, e.g. recency or the kind of file. Default 1. */
  weight?: number;
}

export interface Scored<T> {
  doc: T;
  index: number;
  score: number;
  /** How many of the query's distinct terms matched (directly, by stem, synonym or prefix). */
  matched: number;
  /** Distinct terms in the query. */
  total: number;
}

/**
 * Score every doc against the query and return the ones that matched, best first.
 * `exact: true` turns off synonyms and prefix matches (used where a match deletes something).
 */
export function rank<T extends Doc>(docs: T[], query: string, opts: { exact?: boolean; limit?: number } = {}): Array<Scored<T>> {
  const qTerms = queryTerms(query);
  if (!qTerms.length || !docs.length) return [];

  const tf: Array<Map<string, number>> = [];
  const df = new Map<string, number>();
  let totalLen = 0;
  for (const d of docs) {
    const counts = new Map<string, number>();
    for (const t of tokenize(d.text)) counts.set(t, (counts.get(t) ?? 0) + 1);
    let len = 0;
    for (const [t, c] of counts) {
      df.set(t, (df.get(t) ?? 0) + 1);
      len += c;
    }
    tf.push(counts);
    totalLen += len;
  }
  const N = docs.length;
  const avgLen = totalLen / N || 1;
  const idf = (t: string) => {
    const n = df.get(t) ?? 0;
    return Math.log((N - n + 0.5) / (n + 0.5) + 1);
  };

  // Expand each query term once: itself, its synonyms, and (unless exact) vocabulary terms it prefixes.
  const vocab = opts.exact ? [] : [...df.keys()];
  const expansions = qTerms.map((q) => {
    const list: Array<{ term: string; weight: number }> = [{ term: q, weight: 1 }];
    if (opts.exact) return list;
    for (const s of SYNONYMS.get(q) ?? []) list.push({ term: s, weight: SYNONYM_WEIGHT });
    if (q.length >= 3) for (const v of vocab) if (v !== q && v.startsWith(q)) list.push({ term: v, weight: PREFIX_WEIGHT });
    return list;
  });

  const out: Array<Scored<T>> = [];
  docs.forEach((doc, i) => {
    const counts = tf[i]!;
    if (!counts.size) return;
    let len = 0;
    for (const c of counts.values()) len += c;
    let score = 0;
    let matched = 0;
    for (const variants of expansions) {
      let best = 0;
      for (const { term, weight } of variants) {
        const f = counts.get(term);
        if (!f) continue;
        const s = idf(term) * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * len) / avgLen))) * weight;
        if (s > best) best = s;
      }
      if (best > 0) {
        matched++;
        score += best;
      }
    }
    if (!matched) return;
    out.push({ doc, index: i, score: score * (doc.weight ?? 1), matched, total: qTerms.length });
  });

  // Coverage first, then score; the sort is stable, so callers' order (curated, then newest) breaks ties.
  out.sort((a, b) => b.matched - a.matched || b.score - a.score);
  return opts.limit === undefined ? out : out.slice(0, opts.limit);
}

/** Recency weight for a dated entry: 1.3 today, fading to 1.0 over a few months. */
export function recencyWeight(ageDays: number): number {
  return 1 + 0.3 * Math.exp(-Math.max(0, ageDays) / 30);
}
