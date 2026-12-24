/** `key: value` lines between `---` fences, as used by programs and tools. Trailing `# comments` are dropped. */
export function parseFrontMatter(raw: string): { opts: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  const opts: Record<string, string> = {};
  for (const line of (m?.[1] ?? '').split('\n')) {
    const kv = /^\s*([\w.-]+)\s*:\s*(.*?)\s*(?:\s#.*)?$/.exec(line);
    if (kv) opts[kv[1]!] = kv[2]!.replace(/^["']|["']$/g, '');
  }
  return { opts, body: (m ? m[2]! : raw).replace(/<!--[\s\S]*?-->/g, '').trim() };
}

/** A command as a JSON array (`["node", "x.mjs"]`) or space-separated words. */
export function parseCommand(v: string): string[] {
  const t = v.trim();
  if (t.startsWith('[')) return JSON.parse(t) as string[];
  return t.split(/\s+/).filter(Boolean);
}
