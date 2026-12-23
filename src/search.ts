/**
 * Ranked search for `recall`: BM25 over individual lines (one note, rule or transcript turn each),
 * with light stemming, a few common synonyms and prefix matches. Zero dependencies.
 *
 * A search can hold several wordings of one question. That is how it finds a note that says the same thing in
 * other words without a language model of its own: the AI asking has one, so it sends three ways the note may have
 * been put (`friday recall "late orders" "overdue deliveries" "delayed shipments"`).
 *
 * BM25 with k1 = 1.2 and b = 0.75; synonyms count at 0.7, prefix matches at 0.5, a word one letter off at 0.6.
 * Memory is a few thousand lines of markdown, so there is no persistent index: each query scores everything in one pass.
 *
 * Ranking: how much of the wording is covered, rare words counting for more, times BM25 and the caller's weight
 * (recency). A line that shares only a common word with the question isn't an answer and is left out (`FLOOR`), so
 * "nothing found" means something.
 */

const K1 = 1.2;
const B = 0.75;
const SYNONYM_WEIGHT = 0.7;
const PREFIX_WEIGHT = 0.5;
const TYPO_WEIGHT = 0.6;
/** Extra for a word that comes back in several wordings. */
const REPEAT = 0.3;
/** Least of a wording one matched word has to cover, and least of the best line's score: tuned on test/recall/dev.json. */
const FLOOR = 0.22;
const TAIL = 0.25;

/** Left out where a match deletes something (`exact`): only words that never carry meaning there. */
const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'were', 'be', 'it', 'its', 'this', 'that',
  'what', 'how', 'did', 'does', 'do', 'we', 'i', 'my', 'me', 'our', 'you', 'your', 'about', 'with', 'from', 'by', 'at', 'as',
]);

/** Also left out of a search: the small words of a question, which are in half of all notes and answer none. */
const ASKING = new Set([
  ...STOP,
  'when', 'where', 'who', 'whom', 'whose', 'which', 'why', 'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might', 'must',
  'has', 'have', 'had', 'having', 'been', 'being', 'am', 'if', 'so', 'than', 'then', 'there', 'their', 'them', 'they', 'he', 'she', 'his',
  'her', 'him', 'us', 'any', 'some', 'get', 'gets', 'got', 'just', 'please', 'into', 'but', 'not', 'no', 'one', 'ones', 'thing', 'things',
  'something', 'anything', 'again', 'also', 'still', 'these', 'those', 'let', 'want', 'need', 'needs', 'much', 'many', 'more', 'most',
  'other', 'very', 'really', 'now', 'here', 'because', 'while', 'only', 'up', 'out', 'over', 'll', 've', 're', 'don', 'doesn', 'didn', 'isn', 'won',
]);

/** Stems already worked out: text repeats its words, and stemming them again was most of a search over every session. */
const STEMS = new Map<string, string>();

/** Light English stemmer: plurals, -ed, -ing, -ly and a few derivational endings. Same input, same stem, everywhere. */
export function stem(word: string): string {
  let s = STEMS.get(word);
  if (s === undefined) STEMS.set(word, (s = stemOf(word)));
  return s;
}

/** Everyday words whose forms share no ending, so "who paid" finds "pay". */
const IRREGULAR: Record<string, string> = Object.fromEntries(
  (
    'buy bought|sell sold|pay paid|send sent|tell told|say said|leave left|lose lost|find found|hold held|keep kept|meet met|make made|take took taken|' +
    'give gave given|go went gone|come came|begin began begun|break broke broken|choose chose chosen|write wrote written|speak spoke spoken|drive drove driven|' +
    'teach taught|think thought|bring brought|build built|spend spent|run ran|know knew known|grow grew grown|fall fell fallen|wear wore worn|hide hid hidden|' +
    'do done|see saw seen|eat ate eaten|sleep slept|win won|catch caught|feel felt|mean meant|deal dealt|person people|child children|man men|woman women|foot feet'
  )
    .split('|')
    .flatMap((g) => {
      const [base, ...forms] = g.split(' ') as [string, ...string[]];
      return forms.map((f) => [f, base]);
    }),
);

function stemOf(word: string): string {
  let w = IRREGULAR[word] ?? word;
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

export function tokenize(text: string, skip: Set<string> = STOP): string[] {
  return words(text).filter((t) => !skip.has(t)).map(stem);
}

/** Distinct terms of a search, stemmed, small words left out (all kept when there is nothing else). `exact`: for a delete. */
export function queryTerms(query: string | string[], exact = false): string[] {
  const text = typeof query === 'string' ? query : query.join(' ');
  const kept = tokenize(text, exact ? STOP : ASKING);
  return [...new Set(kept.length ? kept : tokenize(text))];
}

// Everyday abbreviations only: every group widens recall for everyone, and the words of one trade belong to nobody else.
const SYNONYM_GROUPS = [
  ['config', 'configuration'],
  ['docs', 'documentation'],
  ['info', 'information'],
  ['msg', 'message'],
  ['mtg', 'meeting'],
  ['appt', 'appointment'],
  ['dept', 'department'],
  ['approx', 'approximately'],
  ['admin', 'administrator'],
  ['photo', 'photograph'],
];

const SYNONYMS = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  const stems = [...new Set(group.map(stem))];
  for (const s of stems) SYNONYMS.set(s, [...new Set([...(SYNONYMS.get(s) ?? []), ...stems.filter((o) => o !== s)])]);
}

export interface Doc {
  text: string;
  /** Words that say what the line is about without being in it (its project, topic or heading): they count for less. */
  about?: string;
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
  /** How much of the best-matching wording this line covers, 0 to 1, rare words counting for more. */
  cover: number;
  /** How much of the line itself the search covers, the same way: high means the line is about little else. */
  about: number;
}

const ABOUT_WEIGHT = 0.8;

/** One letter added, left out, changed or swapped with its neighbour. */
function oneOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

/**
 * Score every doc against a search and return the ones that matched, best first. `query` is one wording, or several
 * of the same question.
 * `exact: true` turns off synonyms, prefix matches and the floor (used where a match deletes something).
 */
export function rank<T extends Doc>(docs: T[], query: string | string[], opts: { exact?: boolean; limit?: number; floor?: number } = {}): Array<Scored<T>> {
  const wordings = (typeof query === 'string' ? [query] : query).map((q) => queryTerms(q, opts.exact)).filter((t) => t.length);
  const qTerms = [...new Set(wordings.flat())];
  if (!qTerms.length || !docs.length) return [];

  const tf: Array<Map<string, number>> = [];
  const df = new Map<string, number>();
  let totalLen = 0;
  for (const d of docs) {
    const counts = new Map<string, number>();
    for (const t of tokenize(d.text)) counts.set(t, (counts.get(t) ?? 0) + 1);
    let len = 0;
    for (const c of counts.values()) len += c;
    if (d.about && !opts.exact) for (const t of tokenize(d.about)) if (!counts.has(t)) counts.set(t, ABOUT_WEIGHT);
    for (const t of counts.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    tf.push(counts);
    totalLen += len;
  }
  const N = docs.length;
  const avgLen = totalLen / N || 1;
  const idf = (t: string) => {
    const n = df.get(t) ?? 0;
    return Math.log((N - n + 0.5) / (n + 0.5) + 1);
  };

  // Expand each query term once: itself, its synonyms, and (unless exact) vocabulary terms it prefixes, or, for a word
  // no line has, the ones a letter away from it.
  const vocab = opts.exact ? [] : [...df.keys()];
  const expansions = new Map(
    qTerms.map((q) => {
      const list: Array<{ term: string; weight: number }> = [{ term: q, weight: 1 }];
      if (opts.exact) return [q, list] as const;
      for (const s of SYNONYMS.get(q) ?? []) list.push({ term: s, weight: SYNONYM_WEIGHT });
      if (q.length >= 3) for (const v of vocab) if (v !== q && v.startsWith(q)) list.push({ term: v, weight: PREFIX_WEIGHT });
      if (q.length >= 5 && list.every((x) => !df.has(x.term))) for (const v of vocab) if (v.length >= 4 && oneOff(q, v)) list.push({ term: v, weight: TYPO_WEIGHT });
      return [q, list] as const;
    }),
  );
  // In a small memory every word is common, so being common says less there.
  const worth = new Map(qTerms.map((q) => [q, 0.2 + idf(q)] as const));
  const whole = wordings.map((w) => w.reduce((n, t) => n + worth.get(t)!, 0));
  // A word in several wordings is what the question is about.
  const often = new Map(qTerms.map((q) => [q, 1 + REPEAT * (wordings.filter((w) => w.includes(q)).length - 1)] as const));

  const out: Array<Scored<T>> = [];
  docs.forEach((doc, i) => {
    const counts = tf[i]!;
    if (!counts.size) return;
    let len = 0;
    for (const c of counts.values()) if (c >= 1) len += c;
    let score = 0;
    const got = new Map<string, number>();
    const hit = new Set<string>();
    for (const q of qTerms) {
      let best = 0;
      let share = 0;
      let by = '';
      for (const { term, weight } of expansions.get(q)!) {
        const f = counts.get(term);
        if (!f) continue;
        const s = idf(term) * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * len) / avgLen))) * weight;
        if (s > best) {
          best = s;
          share = weight * Math.min(1, f);
          by = term;
        }
      }
      if (best > 0) {
        got.set(q, share);
        hit.add(by);
        score += best * often.get(q)!;
      }
    }
    if (!got.size) return;
    const cover = Math.max(...wordings.map((w, k) => w.reduce((n, t) => n + (got.get(t) ?? 0) * worth.get(t)!, 0) / whole[k]!));
    if (!opts.exact && cover < (opts.floor ?? FLOOR) && got.size < 2) return;
    let own = 0;
    let shared = 0;
    for (const [t, c] of counts) {
      if (c < 1) continue;
      own += idf(t);
      if (hit.has(t)) shared += idf(t);
    }
    out.push({ doc, index: i, about: own ? shared / own : 0, score: score * (opts.exact ? 1 : 0.3 + cover) * (doc.weight ?? 1), matched: got.size, total: qTerms.length, cover });
  });

  // The sort is stable, so callers' order (curated, then newest) breaks ties.
  out.sort((a, b) => b.score - a.score);
  // Far behind the best line is noise around an answer, not more of it.
  const best = out[0]?.score ?? 0;
  const near = opts.exact ? out : out.filter((x) => x.score >= best * TAIL);
  return opts.limit === undefined ? near : near.slice(0, opts.limit);
}

/** Recency weight for a dated entry: 1.3 today, fading to 1.0 over a few months. */
export function recencyWeight(ageDays: number): number {
  return 1 + 0.3 * Math.exp(-Math.max(0, ageDays) / 30);
}
