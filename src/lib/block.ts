/**
 * Managed blocks: Friday only ever owns the text between its markers, so it can live inside
 * files the user (or another harness) also writes to, and be upgraded or removed cleanly.
 */
export const BLOCK_START = '<!-- friday:start (managed by friday: edit ~/.friday, then run `friday sync`) -->';
export const BLOCK_END = '<!-- friday:end -->';

const BLOCK_RE = /<!-- friday:start[^>]*-->[\s\S]*?<!-- friday:end -->[ \t]*(?:\r?\n)?/;

/** A note that quotes Friday's own markers would end the block early, so the body never carries one. */
function neutralize(body: string): string {
  return body.replace(/<!--(\s*)friday:(start|end)/g, '<!--$1friday-$2');
}

export function wrapBlock(body: string): string {
  return `${BLOCK_START}\n${neutralize(body.trim())}\n${BLOCK_END}\n`;
}

export function hasBlock(text: string | null): boolean {
  return !!text && BLOCK_RE.test(text);
}

export function extractBlock(text: string | null): string | null {
  if (!text) return null;
  const m = BLOCK_RE.exec(text);
  return m ? m[0] : null;
}

/** Replace the block if present, otherwise prepend it (identity first, the user's own rules after). */
export function upsertBlock(existing: string | null, body: string): string {
  const block = wrapBlock(body);
  if (!existing || existing.trim() === '') return block;
  // A function, not a string: a replacement string expands `$&`, `$'` and friends found in the user's notes.
  if (BLOCK_RE.test(existing)) return existing.replace(BLOCK_RE, () => block);
  return `${block}\n${existing}`;
}

/** Remove the block and the blank line that separated it from the user's content. */
export function removeBlock(existing: string): string {
  return existing.replace(BLOCK_RE, '').replace(/^\s*\r?\n/, '');
}
