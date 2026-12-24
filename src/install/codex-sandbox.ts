/**
 * Codex runs agent commands in a sandbox that can only write inside the workspace, so
 * `friday remember` from Codex fails with EROFS unless ~/.friday is a writable root.
 *
 * Default setups use `sandbox_mode` + `[sandbox_workspace_write].writable_roots`; Friday adds its
 * home there, marked so uninstall can take it back out. Setups that opted into permission profiles
 * (`default_permissions`) are left alone and get a snippet to paste (rewriting someone's security
 * profile is not Friday's call).
 *
 * Verified with codex 0.174: a profile extending ":workspace" with `"<home>/.friday" = "write"` lets
 * Friday write while every other path outside the workspace stays read-only.
 */
const MARK = '# friday';
const BLOCK_START = '# friday:start (managed by friday: lets Codex write to Friday memory)';
const BLOCK_END = '# friday:end';

export type CodexEdit = { text: string; status: 'added' | 'present' | 'profile-mode' | 'manual' };

const tomlString = (s: string) => JSON.stringify(s.split('\\').join('/'));

export function profileSnippet(fridayHome: string): string {
  return [
    '# In ~/.codex/config.toml, inside the profile named by default_permissions:',
    '[permissions.<your-profile>.filesystem]',
    `${tomlString(fridayHome)} = "write"`,
  ].join('\n');
}

export function ensureWritableRoot(text: string, fridayHome: string): CodexEdit {
  const root = tomlString(fridayHome);
  if (/^\s*default_permissions\s*=/m.test(text)) return { text, status: 'profile-mode' };
  if (text.includes(root)) return { text, status: 'present' };

  const lines = text.split('\n');
  const header = lines.findIndex((l) => /^\s*\[sandbox_workspace_write\]\s*(#.*)?$/.test(l));
  if (header === -1) {
    const sep = text === '' || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    return { text: `${text}${sep}${BLOCK_START}\n[sandbox_workspace_write]\nwritable_roots = [${root}]\n${BLOCK_END}\n`, status: 'added' };
  }
  // Inside the existing table: find writable_roots before the next table header.
  let end = lines.length;
  for (let i = header + 1; i < lines.length; i++) if (/^\s*\[/.test(lines[i]!)) { end = i; break; }
  for (let i = header + 1; i < end; i++) {
    const m = /^(\s*writable_roots\s*=\s*\[)(.*)\](\s*(#.*)?)$/.exec(lines[i]!);
    if (m) {
      const inner = m[2]!.trim();
      lines[i] = `${m[1]}${inner ? `${inner.replace(/,\s*$/, '')}, ` : ''}${root}]${m[3] ?? ''}`;
      lines.splice(i + 1, 0, `${MARK}: added ${root} to writable_roots above`);
      return { text: lines.join('\n'), status: 'added' };
    }
    if (/^\s*writable_roots\s*=/.test(lines[i]!)) return { text, status: 'manual' }; // multi-line array
  }
  lines.splice(header + 1, 0, `writable_roots = [${root}] ${MARK}`);
  return { text: lines.join('\n'), status: 'added' };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function removeWritableRoot(text: string, fridayHome: string): string {
  const root = escapeRe(tomlString(fridayHome));
  const block = new RegExp(`\\n*${escapeRe(BLOCK_START)}\\n[\\s\\S]*?${escapeRe(BLOCK_END)}\\n?`);
  let out = text;
  if (block.test(out)) {
    out = out.replace(block, '');
    if (out !== '' && !out.endsWith('\n')) out += '\n';
  }
  out = out.replace(new RegExp(`^writable_roots = \\[${root}\\] ${MARK}\\n`, 'm'), '');
  const note = new RegExp(`^${MARK}: added .* to writable_roots above\\n`, 'm');
  if (note.test(out)) {
    // Friday appended to the user's own array: take back only its entry.
    out = out.replace(note, '').replace(new RegExp(`,\\s*${root}\\]`), ']').replace(new RegExp(`\\[${root}\\]`), '[]');
  }
  return out;
}
