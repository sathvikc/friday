# friday

One personal AI across the coding tools you already have at work: **Devin, GitHub Copilot (VS Code + CLI), Codex and Claude Code**.

Personal agents like OpenClaw and Hermes aren't an option at most companies. The approved coding tools are. Friday turns them into one assistant with a single soul, memory and set of skills, all living in `~/.friday`. It brings no new runtime, no API keys and no vendor for security to review: just markdown files and a small CLI with zero runtime dependencies.

```
npm i -g github:sathvikc/friday   # or clone, npm install, npm link
friday init --name Jarvis
friday install                   # every supported tool found on this machine
friday teach "I'm a backend engineer on the payments team"
friday teach "always open PRs as drafts"
```

Open Devin, Copilot or Codex: each one knows who it is, who you are, your rules and what happened recently, and can save new memories back for the others.

## How it works

```
~/.friday/                    git repo: every change has history, `friday undo` reverts it
  IDENTITY.md  SOUL.md        who your AI is (name, vibe, personality); hand-written
  USER.md  RULES.md           who you are, how it should work (`friday teach` appends)
  MEMORY.md                   curated long-term facts (small on purpose, capped)
  HEARTBEAT.md                checklist for the background daemon (coming)
  journal/YYYY-MM-DD.md       raw notes from every tool (`friday remember`)
  topics/*.md                 long-term memory loaded on demand (`friday recall`)
  inbox/agent.md, user.md     handoffs between sessions, digests (coming)
  skills/<name>/SKILL.md      shared skills, installed into every tool
  instructions/base.md        the template every tool receives (edit it)
  instructions/harness/*.md   per-tool additions (devin.md, copilot.md, ...)
  adapters/*.json             plug in more tools without code
  friday.json                 installed tools, size caps, settings
```

File names follow the convention OpenClaw and Hermes converged on, except that OpenClaw's `AGENTS.md` is `RULES.md` here, because every coding tool already uses `AGENTS.md` for project instructions.

Friday renders one instruction file per tool from `base.md` plus your memory, then puts it where that tool reads **global** instructions:

| Tool | Instructions | How | Skills |
|---|---|---|---|
| Devin (CLI + Devin Local) | `~/.config/devin/AGENTS.md` | managed block, prepended | `~/.agents/skills` |
| GitHub Copilot (VS Code + CLI) | `~/.copilot/instructions/friday.instructions.md` | own file | `~/.agents/skills` |
| Codex | `~/.codex/AGENTS.md` (or `AGENTS.override.md` if you use one) | managed block, prepended | `~/.agents/skills` |
| Claude Code | `~/.claude/rules/friday.md` | own file | `~/.claude/skills` |

- **Your files are safe.** In a shared file Friday only owns the text between `<!-- friday:start -->` and `<!-- friday:end -->`, backs the file up before touching it the first time, and `friday uninstall` returns it byte-for-byte. Where a tool supports a folder of instruction files, Friday uses its own file and never touches yours.
- **One skills folder for three tools.** Devin, Copilot and Codex all read `~/.agents/skills`, so skills are installed once there instead of being duplicated. Skills you wrote yourself are never overwritten.
- **Repo files are never touched.** Personal memory never goes into `.github/copilot-instructions.md` or a project `AGENTS.md`.
- `COPILOT_HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR` and `FRIDAY_HOME` are honoured.

Agents reach memory through plain terminal commands, so it works even where an org has MCP disabled:

```
friday recall "ledger postgres"
friday remember --from devin "Ledger service moves to Postgres 17 in Q1"
friday teach --from copilot "never force-push shared branches"
friday teach --skill deploy-ledger --description "Deploy the ledger service" - < steps.md
friday forget "ledger postgres" --yes
```

Every change re-renders every installed tool immediately, so something taught in Copilot is known in Devin's next session.

## Commands

| | |
|---|---|
| `friday init [--name N]` | Create `~/.friday`. Safe to re-run: only missing files are created. |
| `friday install [tool…] [--all]` | Add Friday to tools (default: the ones found on this machine). |
| `friday uninstall [tool…] [--all]` | Remove cleanly. |
| `friday sync` | Re-render after editing files in `~/.friday` by hand. |
| `friday doctor` | Memory size against caps, per-tool state (current / stale / missing), token cost. |
| `friday adapters [--json]` | Supported tools, paths, capabilities. |
| `friday render <tool>` | Print exactly what a tool receives. |
| `friday remember / recall / teach / forget` | Memory, see above. |
| `friday history`, `friday undo` | Memory change log and revert. |

`--dry-run` works everywhere.

## Adding a tool

Adapters are plain data. Drop `~/.friday/adapters/<id>.json` with the same shape as the built-ins (`friday adapters --json`), and `friday install <id>` works. A custom adapter with a built-in id replaces the built-in. That's the escape hatch when a tool moves its config before Friday catches up.

```json
{
  "id": "acme",
  "name": "Acme Internal Agent",
  "detect": { "paths": ["~/.acme"], "bins": ["acme"] },
  "instructions": { "mode": "block", "path": "~/.acme/RULES.md" },
  "skills": { "dir": "~/.agents/skills" },
  "capabilities": { "mcp": false, "hooks": false, "skills": true, "headless": false, "transcripts": false },
  "overlay": "Anything only this tool should hear."
}
```

The template engine is deliberately tiny: `{{var}}`, `{{#if x}}…{{else}}…{{/if}}`, `{{#unless x}}`. Instructions adapt to what each tool can do (`caps.skills`, `caps.hooks`, …), not only to its name.

## Roadmap

1. ✅ Core: home layout, renderer, adapters (Devin, Copilot, Codex, Claude Code), remember / recall / teach / forget, doctor, dry-run, git history
2. MCP server (`friday mcp`), registered through each tool's own CLI (`devin mcp add -s user`, `copilot mcp add`, `codex mcp add`)
3. Hooks: inject `inbox/agent.md` at session start, capture at session end
4. Background daemon: mine local transcripts from each tool, distill them with the tool's own headless mode (`devin -p`, `copilot -p`, `codex exec --ephemeral`), journal, inbox and daily digest
5. `friday reflect` (journal → curated memory, single writer), interactive `teach`, `friday import --from openclaw|hermes`, `friday test`

The verified per-tool facts behind all of this (paths, hook events, MCP formats, transcript locations, headless flags) are in [docs/harnesses.md](docs/harnesses.md).

## Development

```
npm install
npm test        # builds, then runs node:test against a throwaway home
```
