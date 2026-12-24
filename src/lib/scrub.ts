/**
 * Secret scrubbing for everything Friday copies out of a conversation into ~/.friday, which is a git
 * repo: the sessions archive, captured and saved conversations. A secret pasted into a chat would
 * otherwise live in git history for good. Each match becomes `[redacted:<kind>]`.
 *
 * The patterns favour precision over recall: a false positive corrupts a code sample in a transcript,
 * so key=value secrets need a value that looks like a secret (a digit, or 20+ characters). This is a
 * safety net, not a guarantee: `docs/contributing/testing.md` asks for a scan of a real archive.
 */
interface Rule {
  kind: string;
  re: RegExp;
  /** Replacement; `$1` keeps a prefix such as `password=` or `https://user:`. */
  to: string;
}

const R = (kind: string, re: RegExp, keep = false): Rule => ({ kind, re, to: keep ? `$1[redacted:${kind}]` : `[redacted:${kind}]` });

const RULES: Rule[] = [
  R('private-key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g),
  R('aws-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g),
  R('github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/g),
  R('gitlab-token', /\bglpat-[A-Za-z0-9_-]{20,}\b/g),
  R('slack-token', /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g),
  R('stripe-key', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g),
  R('api-key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g),
  R('google-key', /\bAIza[0-9A-Za-z_-]{35}\b/g),
  R('npm-token', /\bnpm_[A-Za-z0-9]{36}\b/g),
  R('jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g),
  R('bearer', /(\bBearer\s+)[A-Za-z0-9._~+/-]{20,}=*/g, true),
  // scheme://user:password@host keeps the user and host.
  R('password', /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]{3,}(?=@)/gi, true),
];

// NAME=value or "name": "value" where the name says secret and the value looks like one.
const KEYED = /(\b[A-Za-z0-9_.-]*(?:secret|token|passwd|password|api[_-]?key|apikey|private[_-]?key|access[_-]?key|client[_-]?secret)[A-Za-z0-9_.-]*["']?\s*[:=]\s*["']?)([^\s"'`,;)]+)/gi;
const looksSecret = (v: string) => !/^[$<{%(]|^(?:process|os|env|true|false|null|none|undefined|string|redacted)\b/i.test(v) && v.length >= 8 && (/\d/.test(v) || v.length >= 20);

export function scrubSecrets(text: string): { text: string; count: number } {
  let count = 0;
  let out = text;
  for (const r of RULES) {
    out = out.replace(r.re, (...m: unknown[]) => {
      count++;
      return r.to.replace('$1', String(m[1] ?? ''));
    });
  }
  out = out.replace(KEYED, (all, name: string, value: string) => {
    if (value.startsWith('[redacted:') || !looksSecret(value)) return all;
    count++;
    return `${name}[redacted:secret]`;
  });
  return { text: out, count };
}

export const scrub = (text: string) => scrubSecrets(text).text;
