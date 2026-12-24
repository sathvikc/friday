/**
 * A deliberately tiny template engine (zero dependencies):
 *   {{path.to.value}}
 *   {{#if path}} ... {{else}} ... {{/if}}
 *   {{#unless path}} ... {{/unless}}
 * Blocks can nest. Values that are empty strings, empty arrays, false, null or undefined are falsy.
 */
export type Data = Record<string, unknown>;

function lookup(data: Data, key: string): unknown {
  let cur: unknown = data;
  for (const part of key.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function truthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'string') return v.trim().length > 0;
  return !!v;
}

// Innermost block first: the body may not contain another opening tag.
const BLOCK = /\{\{#(if|unless) ([\w.]+)\}\}((?:(?!\{\{#(?:if|unless) )[\s\S])*?)\{\{\/\1\}\}/;

export function renderTemplate(tpl: string, data: Data): string {
  let out = tpl;
  for (let guard = 0; guard < 1000; guard++) {
    const m = BLOCK.exec(out);
    if (!m) break;
    const [whole, kind, key, body] = m as unknown as [string, string, string, string];
    const [yes, no = ''] = splitElse(body);
    let cond = truthy(lookup(data, key));
    if (kind === 'unless') cond = !cond;
    out = out.slice(0, m.index) + (cond ? yes : no) + out.slice(m.index + whole.length);
  }
  out = out.replace(/\{\{([\w.]+)\}\}/g, (_m, key: string) => {
    const v = lookup(data, key);
    return v === undefined || v === null ? '' : String(v);
  });
  return tidy(out);
}

function splitElse(body: string): [string, string?] {
  const idx = body.indexOf('{{else}}');
  return idx === -1 ? [body] : [body.slice(0, idx), body.slice(idx + '{{else}}'.length)];
}

/** Collapse runs of blank lines left behind by removed blocks. */
export function tidy(s: string): string {
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
