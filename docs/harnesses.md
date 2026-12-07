# Harness reference

What each tool reads and offers, verified on 2026-12-07 against official docs and, where possible, the shipped CLI. When a tool changes, update its adapter in `src/adapters/builtin.ts` (or override it with `~/.friday/adapters/<id>.json`) and this file.

## Devin (CLI + Devin Local)

Source: docs.devin.ai (`/cli/extensibility/rules`, `/skills/overview`, `/mcp/configuration`, `/hooks/overview`, `/hooks/lifecycle-hooks`, `/reference/commands`, `/reference/configuration/read-config-from`).

| | |
|---|---|
| Global rules | `~/.config/devin/AGENTS.md` (Windows `%APPDATA%\devin\AGENTS.md`). `AGENT.md` also works there. Always on. |
| Also reads | `~/.claude/CLAUDE.md` as a global rule; `~/.devin/rules/*.md`, `~/.devin/global_rules.md`. Toggle imports via `read_config_from` in `~/.config/devin/config.json`. |
| Skills (global) | `~/.agents/skills/`, `~/.config/devin/skills/`, `~/.codeium/<channel>/skills/`, `~/.kiro/skills/`, plus imported `~/.copilot/skills/` and `~/.codex/skills/` (Codex ignores `CODEX_HOME` there). |
| MCP | `devin mcp add -s user <name> -- <cmd>` → `~/.config/devin/mcp_config.json`, `{"mcpServers": {...}}` (since v3000.3; older versions used `config.json`). |
| Hooks | `"hooks"` in `~/.config/devin/config.json`; also reads Claude Code format from `~/.claude/settings.json`. Events: PreToolUse, PostToolUse, UserPromptSubmit, Stop, PostCompaction, SessionStart, SessionEnd. Inject context via `hookSpecificOutput.additionalContext` (UserPromptSubmit, SessionStart, PostToolUse). Same events fire in Devin Desktop. |
| Headless | `devin -p "<prompt>"`, `--prompt-file`, `--model`, `--permission-mode`. `-p` fails in untrusted dirs unless `--respect-workspace-trust false`. |
| Sessions | `devin list --format json`. Local store reported at `~/.local/share/devin/cli/sessions.db` (SQLite), not documented officially. |

## GitHub Copilot (VS Code agent mode + Copilot CLI)

Source: `copilot help config`, `copilot help hooks`, `copilot help environment`, `copilot skill --help`, `copilot instruction list` (Copilot CLI 1.0.121), and microsoft/vscode-docs `docs/agents/reference/*` (approved 2026-12-02). VS Code's "Copilot" harness is the same runtime as the CLI and reads the same `~/.copilot`.

| | |
|---|---|
| Personal instructions | `~/.copilot/copilot-instructions.md` and `~/.copilot/instructions/**/*.instructions.md` (`$COPILOT_HOME` moves both). Verified: `copilot instruction list` shows Friday's file under "Personal instructions". |
| Extra dirs | `COPILOT_CUSTOM_INSTRUCTIONS_DIRS` (comma-separated). VS Code's `chat.instructionsFilesLocations` is not inherited by the CLI. |
| Repo files (never written by Friday) | `.github/copilot-instructions.md`, `.github/instructions/**`, `AGENTS.md`, `CLAUDE.md`, `.claude/rules/**`. `~/AGENTS.md` is not read globally. |
| Skills (personal) | `~/.copilot/skills/` or `~/.agents/skills/`. Verified: Friday's skills list under "Personal skills". |
| MCP | `copilot mcp add <name> -- <cmd>` → `~/.copilot/mcp-config.json`, `{"mcpServers": {"x": {"type": "stdio", "command", "args", "tools": ["*"]}}}`. VS Code's profile `mcp.json` (`servers` key) is editor-only. |
| Hooks | `~/.copilot/hooks/*.json` (`{"version": 1, "hooks": {...}}`) or `hooks` in `~/.copilot/settings.json`. Events: sessionStart, sessionEnd, userPromptSubmitted, preToolUse, postToolUse, preCompact, subagentStart/Stop, agentStop. Claude Code event names also work and get Claude field names. `additionalContext` is honoured on userPromptSubmitted and postToolUse. |
| Headless | `copilot -p "<prompt>" -s --allow-all-tools --model <m> --output-format json`. `--no-custom-instructions` skips AGENTS.md and related files. |
| Sessions | `~/.copilot/session-state/<id>/events.jsonl` + `workspace.yaml`; index in `~/.copilot/session-store.db`. |
| Enterprise switches | `chat.mcp.access: "none"`, `allowedMcpServers: []`, policies `ChatMCP`, `ChatHooks`, `ChatAllowManagedHooksOnly`, `ChatStrictPluginOnlyCustomization` (blocks standalone user instructions, skills and MCP). |

## Codex (CLI + IDE)

Source: learn.chatgpt.com/docs (`agent-configuration/agents-md`, `build-skills`, `hooks`) and `codex --help` (0.174.0).

| | |
|---|---|
| Global instructions | `$CODEX_HOME/AGENTS.override.md` if present and non-empty, **otherwise** `AGENTS.md` (`CODEX_HOME` defaults to `~/.codex`). Only one file is used at the global level. |
| Size | Combined instructions stop at `project_doc_max_bytes` (32 KiB default). |
| Skills (user) | `$HOME/.agents/skills`. Skill name and description lists are budgeted at ~2% of context. |
| MCP | `codex mcp add <name> -- <cmd>` → `[mcp_servers.<name>]` in `~/.codex/config.toml`. |
| Hooks | `$CODEX_HOME/hooks.json` or `[hooks]` in `config.toml`. Events include SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, PreCompact, PostCompact, SubagentStart/Stop, Stop. **New or changed hooks must be trusted in `/hooks` before they run.** |
| Headless | `codex exec "<prompt>" --ephemeral --json -o <file> --skip-git-repo-check -s read-only -m <model>`. `--ephemeral` keeps Friday's own runs out of the transcript store. |
| Sessions | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` (session_meta, turn_context, response_item, event_msg). Not officially documented. |

## Claude Code

Source: code.claude.com/docs (`memory`, `skills`, `hooks`, `mcp`, `sessions`, `cli-reference`).

| | |
|---|---|
| Global instructions | `~/.claude/CLAUDE.md` and `~/.claude/rules/*.md` (Friday uses `rules/friday.md`). `CLAUDE_CONFIG_DIR` moves everything. |
| Skills | `~/.claude/skills/<name>/SKILL.md` (don't name one `synced`). |
| MCP | `claude mcp add --scope user` → `~/.claude.json`. |
| Hooks | `~/.claude/settings.json` `hooks`. SessionStart stdout or `hookSpecificOutput.additionalContext` is injected. Input includes `session_id`, `transcript_path`, `cwd`. |
| Headless | `claude -p --output-format json --no-session-persistence --model <m>`. |
| Sessions | `~/.claude/projects/<cwd-slug>/<session-id>.jsonl`. Format is internal and changes between versions. |

## Cross-tool overlaps to remember

- Devin reads `~/.claude/CLAUDE.md`, so Friday writes Claude Code memory to `~/.claude/rules/` to avoid double-loading in Devin.
- Devin, Copilot and Codex all read `~/.agents/skills`, so skills are installed there once. Devin also imports `~/.copilot/skills` and `~/.codex/skills`, so Friday never writes those.
- VS Code can load `~/.claude/rules` for some harnesses. If Copilot in VS Code shows Friday twice, keep only one of the copilot or claude adapters on that machine.
- Codex and Copilot both read a repo's `AGENTS.md`/`CLAUDE.md`. That's project territory and Friday stays out of it.
