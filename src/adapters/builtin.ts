import type { AdapterSpec } from './types.js';

/**
 * Built-in adapters, in priority order: Devin, Copilot, Codex, then Claude Code.
 * Every path below was checked against official docs or the shipped CLI (see docs/harnesses.md).
 *
 * Shared skills: Devin, Copilot and Codex all read ~/.agents/skills, so Friday installs skills there
 * once instead of copying them into three tool-specific folders (which would show up as duplicates).
 */
export const BUILTIN_ADAPTERS: AdapterSpec[] = [
  {
    id: 'devin',
    name: 'Devin (CLI + Devin Local)',
    priority: 10,
    detect: {
      paths: [{ default: '~/.config/devin', win32: '${APPDATA}/devin' }],
      bins: ['devin'],
    },
    instructions: {
      mode: 'block',
      path: { default: '~/.config/devin/AGENTS.md', win32: '${APPDATA}/devin/AGENTS.md' },
    },
    skills: { dir: '~/.agents/skills' },
    capabilities: { mcp: true, hooks: true, skills: true, headless: true, transcripts: true },
    sources: [
      'https://docs.devin.ai/cli/extensibility/rules.md',
      'https://docs.devin.ai/cli/extensibility/skills/overview.md',
      'https://docs.devin.ai/cli/extensibility/mcp/configuration.md',
      'https://docs.devin.ai/cli/extensibility/hooks/overview.md',
    ],
    notes: [
      'Devin also reads ~/.claude/CLAUDE.md as a global rule. Friday writes Claude Code memory to ~/.claude/rules/friday.md instead, so Devin never loads it twice.',
      'Devin also reads ~/.copilot/skills and ~/.codex/skills. Keep skills in ~/.agents/skills only to avoid duplicates.',
    ],
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot (VS Code + Copilot CLI)',
    priority: 20,
    detect: {
      paths: ['${COPILOT_HOME:-~/.copilot}'],
      bins: ['copilot', 'code', 'code-insiders'],
    },
    instructions: {
      mode: 'file',
      path: '${COPILOT_HOME:-~/.copilot}/instructions/friday.instructions.md',
      frontmatter: '---\nname: friday\ndescription: "Friday: your personal AI identity, user profile, rules and memory"\napplyTo: "**"\n---\n',
    },
    skills: { dir: '~/.agents/skills' },
    capabilities: { mcp: true, hooks: true, skills: true, headless: true, transcripts: true },
    sources: [
      'copilot help config (Copilot CLI 1.0.121): "copilot-instructions.md and instructions/*.instructions.md: personal custom instructions"',
      'copilot skill --help: "Personal ~/.copilot/skills/ or ~/.agents/skills/"',
      'https://github.com/microsoft/vscode-docs/blob/main/docs/agents/reference/custom-instructions-reference.md',
    ],
    notes: [
      'VS Code agent mode and Copilot CLI share the Copilot runtime and ~/.copilot, so one adapter covers both.',
      'Friday never writes .github/copilot-instructions.md: that file lives in the repo and would be committed.',
    ],
  },
  {
    id: 'codex',
    name: 'OpenAI Codex (CLI + IDE)',
    priority: 30,
    detect: {
      paths: ['${CODEX_HOME:-~/.codex}'],
      bins: ['codex'],
    },
    instructions: {
      mode: 'block',
      path: '${CODEX_HOME:-~/.codex}/AGENTS.md',
      // "Codex reads AGENTS.override.md if it exists. Otherwise, Codex reads AGENTS.md."
      preferExisting: ['${CODEX_HOME:-~/.codex}/AGENTS.override.md'],
      maxBytes: 32 * 1024,
    },
    skills: { dir: '~/.agents/skills' },
    capabilities: { mcp: true, hooks: true, skills: true, headless: true, transcripts: true },
    sources: [
      'https://learn.chatgpt.com/docs/agent-configuration/agents-md.md',
      'https://learn.chatgpt.com/docs/build-skills.md ($HOME/.agents/skills)',
      'https://learn.chatgpt.com/docs/hooks.md',
    ],
    notes: ['Codex caps combined AGENTS.md content at 32 KiB (project_doc_max_bytes), global file included.'],
  },
  {
    id: 'claude',
    name: 'Claude Code',
    priority: 40,
    detect: {
      paths: ['${CLAUDE_CONFIG_DIR:-~/.claude}'],
      bins: ['claude'],
    },
    instructions: {
      mode: 'file',
      path: '${CLAUDE_CONFIG_DIR:-~/.claude}/rules/friday.md',
    },
    skills: { dir: '${CLAUDE_CONFIG_DIR:-~/.claude}/skills' },
    capabilities: { mcp: true, hooks: true, skills: true, headless: true, transcripts: true },
    sources: ['https://code.claude.com/docs/en/memory', 'https://code.claude.com/docs/en/skills'],
    notes: ['Uses ~/.claude/rules/ so your ~/.claude/CLAUDE.md stays untouched.'],
  },
];
