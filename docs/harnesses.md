# Harness reference

What each tool reads and offers, verified on 2026-12-07 against official docs and, where possible, the shipped CLI. When a tool changes, update it in `src/harnesses/builtin.ts` (or override it with `~/.friday/harnesses/<id>.json`) and this file.

## Sessions and models at a glance (2026-12-14)

Where each tool keeps its sessions, whether Friday can read them, and whether hook input names the model. Sources: each tool's docs as of 2026-12, and the per-tool sections below. Rows marked † are in [local-testing.md](local-testing.md).

| Tool | Sessions | Kept | Friday reads it | Friday writes its own copy | Model in hook input |
|---|---|---|---|---|---|
| Claude Code | `~/.claude/projects/<slug>/<id>.jsonl` | 30 days by default (`cleanupPeriodDays`; 0 keeps them) | yes | no: the archive copies it | SessionStart `model` (string or object) † |
| Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | no documented cleanup | yes | no | every hook: `model`, the active model slug † |
| Copilot CLI | `~/.copilot/session-state/<id>/events.jsonl` (+ a SQLite session store) | until deleted | yes † | no | none; `COPILOT_MODEL` if set |
| VS Code Copilot | local JSONL snapshots in VS Code user data | retention unverified | yes | no | none |
| Devin CLI | `~/.local/share/devin/cli/sessions.db` (SQLite, JSON rows) | ? | yes † | no | none; `DEVIN_MODEL` if set |
| Devin Desktop / cloud | encrypted / not on the machine | n/a | no | the agent, with `save-conversation` | none |

## Devin (CLI + Devin Local)

Verified with **devin 3000.16.16** on a throwaway HOME (no login needed): `devin rules list` shows `~/.config/devin/AGENTS.md` as `Standard · always-on` and `~/.claude/CLAUDE.md` as `Claude · always-on` (but not `~/.claude/rules/*`); `devin skills list` shows Friday's skills from `~/.agents/skills`; `devin skills paths` lists user skills in `~/.config/devin/skills`, `~/.config/cognition/skills`, `~/.agents/skills`. Base prompt starts "You are Devin, a powerful agentic AI coding assistant created by Cognition".

Install: `curl -fsSL https://cli.devin.ai/install.sh | bash` (macOS/Linux, into `~/.local/share/devin` + `~/.local/bin/devin`), `brew install --cask devin-cli`, or `irm https://static.devin.ai/cli/setup.ps1 | iex` (Windows).

Source: docs.devin.ai (`/cli/extensibility/rules`, `/skills/overview`, `/mcp/configuration`, `/hooks/overview`, `/hooks/lifecycle-hooks`, `/reference/commands`, `/reference/configuration/read-config-from`).

| | |
|---|---|
| Global rules | `~/.config/devin/AGENTS.md` (Windows `%APPDATA%\devin\AGENTS.md`). `AGENT.md` also works there. Always on. |
| Also reads | `~/.claude/CLAUDE.md` as a global rule; `~/.devin/rules/*.md`, `~/.devin/global_rules.md`. Toggle imports via `read_config_from` in `~/.config/devin/config.json`. |
| Skills (global) | `~/.agents/skills/`, `~/.config/devin/skills/`, `~/.codeium/<channel>/skills/`, `~/.kiro/skills/`, plus imported `~/.copilot/skills/` and `~/.codex/skills/` (Codex ignores `CODEX_HOME` there). |
| MCP | `devin mcp add -s user <name> -- <cmd>` → `~/.config/devin/mcp_config.json`, `{"mcpServers": {...}}` (since v3000.3; older versions used `config.json`). |
| Hooks | `"hooks"` in `~/.config/devin/config.json`; also reads Claude Code format from `~/.claude/settings.json`. Events: PreToolUse, PostToolUse, UserPromptSubmit, Stop, PostCompaction, SessionStart, SessionEnd. Inject context via `hookSpecificOutput.additionalContext` (UserPromptSubmit, SessionStart, PostToolUse). Same events fire in Devin Desktop. Input: `session_id`, SessionStart `source` (`startup`/`resume`), SessionEnd `reason`; no `cwd` or `transcript_path`, but `DEVIN_PROJECT_DIR` is set. No pre-compaction event. Because Devin also runs `~/.claude/settings.json` hooks, Friday's Claude Code hooks fire inside Devin too: `friday hook` treats them as Devin's and runs `start` once per session. **Not verified live** (needs a login): that hook `session_id` equals the `sessions.id` row Friday reads for capture. |
| Headless | `devin -p "<prompt>"`, `--prompt-file`, `--model`, `--permission-mode`. `-p` fails in untrusted dirs unless `--respect-workspace-trust false`. The background job runs `devin -p --prompt-file <file> --permission-mode normal --respect-workspace-trust false`. Bare `-p` read stdin in devin 3000.16.16, but on 2026-12-21 a newer Devin on a work Mac exited 1 with usage text naming `devin -p --prompt-file prompt.txt`, so the prompt now goes in a file. No effort flag. Models: `devin models list` (needs a login), so Friday ships none. **Not verified live as a distiller.** Devin saves these runs as sessions; Friday ignores sessions whose working directory is a `friday-job-*` folder. |
| Missed SessionStart (2026-12-22) | On a work Mac, Devin started a session in a newly opened window (`devin .`) with no SessionStart hook run, while the same day a session in another folder did get one; that session's prompts ran UserPromptSubmit. Cause unknown. Friday now sends the start context with the first prompt of any session whose start hook didn't run (shared once-per-session mark). |
| Hooks, several per event | His Devin config holds his own UserPromptSubmit group before Friday's. Devin's hooks docs give the schema (event → groups, each with `matcher` and `hooks`) but don't say how several groups' outputs combine. Friday's prompt hook prints nothing unless a topic matches, so a Devin answer naming only another hook's output on a plain prompt is expected; project notes come from `SessionStart`. |
| Sessions | Devin CLI keeps sessions **locally in SQLite**: `~/.local/share/devin/cli/sessions.db` (log line "session store: Sqlite (default)", devin 3000.16.16). Tables: `sessions` (id, working_directory, model, title, main_chain_id, created_at, last_activity_at, metadata), `message_nodes` (session_id, node_id, parent_node_id, `chat_message` TEXT, created_at), `prompt_history` (content, timestamp, session_id). Verified with a logged-in devin 3000.16.16 (`devin -p`): `chat_message` is plain JSON, `{message_id, role: "system"|"user"|"assistant"|"tool", content: string, tool_calls?, thinking?, tool_call_id?, metadata: {is_user_input, …}}`. The active branch is `sessions.main_chain_id` → `parent_node_id` links; it starts with the system prompt, MCP list, `<system_info>`, `<rules>` and `<available_skills>` as `system` messages. Typed prompts are `role:"user"` with `metadata.is_user_input: true`; tool output is `role:"tool"`; an assistant message that only calls a tool has `content:""`. Newer tables: `subagent_heads`, `tool_call_state`, an FTS5 index `message_search`, and `sessions.hidden`. Friday's `recall` reads it (`transcripts.format: "devin-sqlite"`). Where Devin keeps it on Windows is unverified. Devin loaded `~/.claude/CLAUDE.md` raw as an always-on rule (`content_bytes` equal to the file, `@` imports not resolved). `devin list --format json` lists sessions; `devin acp` is an Agent Client Protocol server (its `initialize` returned an internal error when not logged in). Devin Desktop (Windsurf-based) history appears to be encrypted: use `friday-save-conversation` there. |
| Sandbox | Off unless started with `--sandbox`. Writable paths then come from `Write(...)` scopes in `permissions.allow` in `~/.config/devin/config.json` (JSONC). Friday doesn't edit it; the error message explains. Exact scope syntax for a home path unverified. |

## GitHub Copilot (VS Code agent mode, Copilot CLI, GitHub Copilot app)

The GitHub Copilot app (macOS, Windows, Linux) "is built on GitHub Copilot CLI": skills and MCP servers configured for the CLI are automatically available in it, and it has its own "App instructions" field (Settings → Sessions). The docs don't say outright that it reads `~/.copilot/instructions`; it should, since it runs on the CLI runtime. Verify on a real install. Source: https://docs.github.com/en/copilot/concepts/copilot-surfaces/github-copilot-app, https://docs.github.com/en/copilot/how-tos/github-copilot-app/customize-github-copilot-app

Source: `copilot help config`, `copilot help hooks`, `copilot help environment`, `copilot skill --help`, `copilot instruction list` (Copilot CLI 1.0.121), and microsoft/vscode-docs `docs/agents/reference/*` (approved 2026-12-02). VS Code's "Copilot" harness is the same runtime as the CLI and reads the same `~/.copilot`.

Re-checked 2026-12-15 with Copilot CLI 1.0.126 against a throwaway home, no login: after `friday install copilot`, `copilot instruction list` shows `~/.copilot/instructions/friday.instructions.md` under Personal instructions and `copilot skill list` shows all nine `friday-*` skills under Personal skills. `gh copilot` (gh 2.89.0) runs this same Copilot CLI (from PATH, or downloaded to gh's data folder), so it reads the same `~/.copilot`; it isn't a separate tool for Friday.

| | |
|---|---|
| Personal instructions | `~/.copilot/copilot-instructions.md` and `~/.copilot/instructions/**/*.instructions.md` (`$COPILOT_HOME` moves both). Verified: `copilot instruction list` shows Friday's file under "Personal instructions". |
| Extra dirs | `COPILOT_CUSTOM_INSTRUCTIONS_DIRS` (comma-separated). VS Code's `chat.instructionsFilesLocations` is not inherited by the CLI. |
| Repo files (never written by Friday) | `.github/copilot-instructions.md`, `.github/instructions/**`, `AGENTS.md`, `CLAUDE.md`, `.claude/rules/**`. `~/AGENTS.md` is not read globally. |
| Skills (personal) | `~/.copilot/skills/` or `~/.agents/skills/`. Verified: Friday's skills list under "Personal skills". |
| MCP | `copilot mcp add <name> -- <cmd>` → `~/.copilot/mcp-config.json`, `{"mcpServers": {"x": {"type": "stdio", "command", "args", "tools": ["*"]}}}`. VS Code's profile `mcp.json` (`servers` key) is editor-only. |
| Hooks | `~/.copilot/hooks/*.json` (`{"version": 1, "hooks": {...}}`) or `hooks` in `~/.copilot/settings.json`. Events: sessionStart, sessionEnd, userPromptSubmitted, preToolUse, postToolUse, preCompact, subagentStart/Stop, agentStop. Claude Code event names also work and get Claude field names. `additionalContext` is honoured on userPromptSubmitted and postToolUse (2026-12 docs also list sessionStart; **not verified live**), so Friday's start context rides on the first `userPromptSubmitted` of each session (later prompts return at once, 5 s timeout) and prints `additionalContext` both at the top level and under `hookSpecificOutput`. sessionStart input has no model field (sessionId, timestamp, cwd, source, initialPrompt), so per-model files reach Copilot only through `COPILOT_MODEL`. Input is camelCase (`sessionId`, `cwd`) under Copilot names. Commands: `bash` and `powershell` fields; PowerShell needs `& ` before a quoted path. Friday owns `~/.copilot/hooks/friday.json` (userPromptSubmitted, sessionEnd, preCompact). **Not verified live** (needs a login): that the hook's `sessionId` names the `session-state/<id>/` folder, as `COPILOT_AGENT_SESSION_ID` does. |
| Headless | `copilot -p "<prompt>" -s --allow-all-tools --model <m> --output-format json`. `--no-custom-instructions` skips AGENTS.md and related files. The background job runs `copilot -p <prompt> -s --no-custom-instructions --disable-builtin-mcps --no-auto-update` (`-p` takes the prompt as an argument; Windows caps it at about 30,000 characters, so a longer batch falls through to the next runner, and when every runner is capped the job cuts its batches to fit). On Windows an npm install puts `copilot.cmd` on PATH; the job runs the script that shim wraps with node, never through cmd.exe, so prompt text can't run as a command and newlines survive. Copilot CLI 1.0.128 also runs non-interactively on piped stdin alone (it went straight to the sign-in check with no TTY); whether piped text is used as the prompt is **not verified** (needs a login), so `-p` stays. **Not verified live as a distiller** (needs a login). Copilot saves these runs as sessions; Friday ignores sessions whose working directory is a `friday-job-*` folder. |
| Models (copilot 1.0.123) | `--model auto` or `--model fusion` (same thing: Auto is shown as Copilot Fusion; stored ID stays `auto`) lets Copilot route each request. `--auto-tier efficiency\|balance\|intelligence` (env `COPILOT_AUTO_TIER`) picks the routing profile. On 2026-12-21 Copilot refused `efficiency` on a work Mac ("The `efficiency` Auto profile is no longer available. Set --auto-tier to balance or intelligence."), though `copilot help config` 1.0.129 still names it; Friday's recommended tier is now `balance`, and a saved runner with a tier Friday no longer lists falls back to it. The Fusion tier `standard\|high\|max` is config-only (`copilot config fusionTier`). `--reasoning-effort none\|minimal\|low\|medium\|high\|xhigh\|max` (levels depend on the model). `--context default\|long_context` for tiered-pricing models. `--max-ai-credits` caps a session's AI credits (minimum 30). `copilot help config` lists the model IDs with no login (no context, effort or price per model). VS Code's Auto model is the same server-side router; Friday reaches it through the CLI. |
| Sessions | `~/.copilot/session-state/<id>/events.jsonl` + `workspace.yaml`; index in `~/.copilot/session-store.db`. Verified with copilot 1.0.122 (`copilot -p`): events are `{type, data, id, timestamp, parentId}`; turns are `user.message` (`data.content` is what was typed, `data.transformedContent` adds injected context) and `assistant.message` (`data.content`, `data.toolRequests`); also `system.message` (the system prompt), `instruction.update`, `assistant.turn_start/turn_end`, `session.*`. `workspace.yaml` has `id`, `cwd`, `client_name` (`github/cli`, `github/autopilot` for the app, `vscode-agent-host`). Commands the agent runs see `COPILOT_AGENT_SESSION_ID` (equal to the session-state folder name), `COPILOT_CLI`, `COPILOT_CLI_PATH`, `COPILOT_CLI_BINARY_VERSION`. In `-p` runs, `node …/cli.js save-conversation --session` was refused for approval even with `--allow-tool 'shell(node:*)'` and with `FRIDAY_HOME` inside the workspace, while `shell(printenv)` and `shell(env)` ran; cause unverified (its help says a command that runs outside the sandbox always prompts). Sessions from the Copilot app and VS Code on this machine had no `events.jsonl` with messages. |
| VS Code sessions | macOS: `~/Library/Application Support/{Code,Code - Insiders}/User/...`; Linux: `~/.config/{Code,Code - Insiders}/User/...`; Windows: `%APPDATA%\{Code,Code - Insiders}\User\...`. Friday reads modern `chatSessions` and `globalStorage/emptyWindowChatSessions` snapshots, including profiles. The initial `kind: 0` snapshot contains `v.requests[]` with `message.text` and `response[]`; visible response entries have no `kind`, while thinking, tool invocation and other UI parts have one. Later `kind: 1`/`kind: 2` records update or remove state; some removal records are over 100 MB, so Friday reads only the first snapshot. Friday also reads historical `workspaceStorage/*/GitHub.copilot-chat/transcripts/*.jsonl` event logs, including profile and Insiders locations; `user.message` and `assistant.message` carry visible text in `data.content`. Tool execution events, including subagent output, are excluded. Since event-log IDs may overlap snapshots and distinct workspace copies can differ, these files receive stable path-namespaced archive keys. The local index is not authoritative: Friday scans retained files directly, and `copilotcli:` references are already represented by the CLI adapter when their source files remain available. |
| VS Code hooks (2026-12-22) | VS Code docs (code.visualstudio.com/docs/agent-customization/hooks, agents/reference/hooks-reference): the **Copilot** session target reads `~/.copilot/hooks/*.json` (camelCase events, `command`/`bash`/`powershell`), and its docs name only `postToolUse` as adding top-level `additionalContext`. The **Local** target (the default on a work Mac) runs in the extension host with PascalCase events plus Copilot aliases, `command` with `windows`/`linux`/`osx` overrides; `SessionStart` adds context through `hookSpecificOutput.additionalContext`, `UserPromptSubmit` can't add context. `chat.hookFilesLocations` (default `{}`) is Local-only. On that Mac, VS Code Local ran Friday's `userPromptSubmitted` start hook (start markers written) but the notes never reached the model, so Friday also registers `sessionStart` (`hooks.alsoStart`), answering as `SessionStart`. One hook run failed with `EAGAIN` reading stdin with `readFileSync(0)`; hooks now read stdin as a stream. |
| Enterprise switches | `chat.mcp.access: "none"`, `allowedMcpServers: []`, policies `ChatMCP`, `ChatHooks`, `ChatAllowManagedHooksOnly`, `ChatStrictPluginOnlyCustomization` (blocks standalone user instructions, skills and MCP). |

## Codex (CLI + IDE)

Source: learn.chatgpt.com/docs (`agent-configuration/agents-md`, `build-skills`, `hooks`) and `codex --help` (0.174.0).

| | |
|---|---|
| Global instructions | `$CODEX_HOME/AGENTS.override.md` if present and non-empty, **otherwise** `AGENTS.md` (`CODEX_HOME` defaults to `~/.codex`). Only one file is used at the global level. |
| Size | Combined instructions stop at `project_doc_max_bytes` (32 KiB default). |
| Skills (user) | `$HOME/.agents/skills`. Skill name and description lists are budgeted at ~2% of context. |
| MCP | `codex mcp add <name> -- <cmd>` → `[mcp_servers.<name>]` in `~/.codex/config.toml`. |
| Hooks | `$CODEX_HOME/hooks.json` or `[hooks]` in `config.toml`. Events include SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, PreCompact, PostCompact, SubagentStart/Stop, Stop. **New or changed hooks must be trusted in `/hooks` before they run.** On by default (`codex features list`: `hooks stable true`). SessionEnd times out after 1 s by default, 3 s at most; SessionStart output over ~2,500 tokens is cut to a preview. Input: `session_id` (the thread id, same as `CODEX_THREAD_ID`), `transcript_path`, `cwd`, SessionStart `source`, PreCompact `trigger`. **Verified with codex 0.174** (`exec --dangerously-bypass-hook-trust`): SessionStart context reached the model (it appears in the rollout), SessionEnd ran and found the rollout by `session_id`. |
| Headless (background job) | `codex exec --ephemeral --skip-git-repo-check --sandbox read-only --color never -o <file>`, prompt on stdin, `-m <model>` to choose the model, `-c model_reasoning_effort=<level>` for effort (`codex exec --help`, 0.174). `codex debug models` prints the model catalog as JSON with no login: `slug`, `display_name`, `description`, `visibility` (`list` or `hide`), `context_window`, `max_context_window`, `supported_reasoning_levels` (`low`…`max`, some `ultra`), `default_reasoning_level`, `service_tiers` (`priority`: 2x speed, more usage). No prices. **Not verified live** (needs a login). |
| Local memory (import) | `memories` feature, off by default (`codex features list`). Store in `$CODEX_HOME/memories/` or, in new homes, `memories_v2/` (developers.openai.com/codex/memories). Files include MEMORY.md and memory_summary.md. |
| Headless | `codex exec "<prompt>" --ephemeral --json -o <file> --skip-git-repo-check -s read-only -m <model>`. `--ephemeral` keeps Friday's own runs out of the transcript store. |
| Sessions | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` (session_meta, turn_context, response_item, event_msg). Not officially documented. Verified on codex 0.171 (CLI and Codex Desktop, 331 real rollouts): the first line's `session_meta.payload.source` is an object `{subagent: …}` for threads Codex ran itself, either guardian auto-approval reviews (`{other:"guardian"}`, `thread_source:"guardian_review"`) or spawned agents (`{thread_spawn:{parent_thread_id, agent_role, …}}`); the user's own threads have `source:"vscode"` (or similar) and `thread_source:"user"` (absent in older files). Attached files come first in the user text, `# Files mentioned by the user:` (paths) … `## My request:\n<text>`, which Friday strips to the request; `# Files pasted by the user:` holds the user's own text and is kept; pasted images are `<image …>`/`</image>` text parts around an `input_image`. That first line is 20 to 30 KB (it holds the base instructions). Commands the agent runs see `CODEX_THREAD_ID` (also `CODEX_SESSION_ID`, same value), `CODEX_SANDBOX=seatbelt`, `CODEX_VERSION`; the rollout is `rollout-<time>-<CODEX_THREAD_ID>.jsonl`, and a thread resumed later continues in `rollout-<time>-<id>_<page id>.jsonl` without repeating earlier turns (`history_mode:"paginated"`). |
| Sandbox | Default `workspace-write`: the workspace and temp dirs are writable, everything else read-only (writes fail with `EROFS`). Legacy config: `[sandbox_workspace_write] writable_roots = [...]`, used while `sandbox_mode = "workspace-write"`. Permission profiles (`default_permissions = "<name>"`, `[permissions.<name>] extends = ":workspace"`, `[permissions.<name>.filesystem] "<path>" = "write"`) replace it and can't be combined with it. |

Sandbox verified with codex 0.174 on Linux (`codex sandbox`, throwaway HOME): without config, `friday remember` fails with EROFS. With Friday's block in `config.toml` and `-c sandbox_mode="workspace-write"`, `remember` writes `[codex · payments]` to the journal, `$HOME/outside.txt` is still refused, and after `friday uninstall codex` `~/.friday` is read-only again. A profile extending `:workspace` with `"<home>/.friday" = "write"` also works. `codex sandbox` alone (no `sandbox_mode`) models profiles, not the legacy table, so test legacy with `-c sandbox_mode=...`.

## Claude Code

Source: code.claude.com/docs (`memory`, `skills`, `hooks`, `mcp`, `sessions`, `cli-reference`).

| | |
|---|---|
| Global instructions | `~/.claude/CLAUDE.md` and `~/.claude/rules/*.md` (Friday uses `rules/friday.md`). `CLAUDE_CONFIG_DIR` moves everything. |
| Skills | `~/.claude/skills/<name>/SKILL.md` (don't name one `synced`). |
| MCP | `claude mcp add --scope user` → `~/.claude.json`. |
| Hooks | `~/.claude/settings.json` `hooks`. SessionStart stdout or `hookSpecificOutput.additionalContext` is injected (10,000 characters per field). Input includes `session_id`, `transcript_path`, `cwd`, SessionStart `source` (`startup`/`resume`/`clear`/`compact`), PreCompact `trigger`, SessionEnd `reason`. SessionEnd hooks get 1.5 s unless a hook sets a longer `timeout` (Friday sets 10). Interactive sessions hold hooks back until the workspace trust dialog is accepted. **Verified with claude 2.1.339** (`claude -p`): the model answered from a project note the SessionStart hook added, and SessionEnd journaled the session by `session_id`. |
| Headless (background job) | `claude -p --no-session-persistence --tools "" --strict-mcp-config --output-format text`, prompt on stdin. **Verified with claude 2.1.339**: distilled a real session into a note, an open task and two proposals. `--model` takes an alias (`haiku`, `sonnet`, `opus`, `fable`) or a full name; `--effort low|medium|high|xhigh|max`; `--fallback-model` (2.1.340 help). Claude Code has no command that lists models, so Friday ships the aliases with API list prices. `--model haiku --effort low` verified on 2.1.340: two real sessions in 15 s. `--model haiku` verified on 2.1.339: a 4 MB real transcript (cut to 60,000 characters) distilled in 18 s into six notes, three open tasks and three proposals. |
| Local memory (import) | `~/.claude/CLAUDE.md`, `~/.claude/rules/*.md`, auto memory `~/.claude/projects/<project>/memory/*.md`. |
| Headless | `claude -p --output-format json --no-session-persistence --model <m>`. |
| Sessions | `~/.claude/projects/<cwd-slug>/<session-id>.jsonl`. Format is internal and changes between versions. Turns are `{type:"user"|"assistant", message:{role, content}}` (content a string or parts: `text`, `tool_use`, `tool_result`); messages typed mid-turn are `{type:"attachment", attachment:{type:"queued_command", prompt, origin:{kind:"human"}}}` (verified on a real 2026-12 session). Skip `isMeta`, `isSidechain` and text starting with tags such as `<command-name>`. Also seen in claude 2.1.337 (467 real sessions): line types `api-request`, `api-request-blob`, `api-request-shape` replay the prompt with `message.role` set (not turns); `isCompactSummary` summaries; `isApiErrorMessage` and `message.model:"<synthetic>"` replies (rate limits, "No response requested."); `[Request interrupted by user…]` markers; `entrypoint:"sdk-cli"` for headless `claude -p` runs (`cli` and `claude-desktop` are interactive). Subagent threads are separate files, `projects/<slug>/<session>/subagents/agent-*.jsonl`, every line `isSidechain:true`. The slug is the real path (symlinks resolved) with `/` and `_` replaced by `-` (`/var/folders/vy/q_cx…` → `-private-var-folders-vy-q-cx-…`); other punctuation such as `.` is probably the same, unverified. Commands the agent runs see `CLAUDE_CODE_SESSION_ID`, so the current transcript is `projects/<slug>/<CLAUDE_CODE_SESSION_ID>.jsonl`. |

## MCP registration (verified)

Throwaway HOME, real CLIs: `devin` 3000.16.16, `copilot` 1.0.121, `codex` 0.174.0, `claude` 2.1.337. `friday install` ran `devin mcp add -s user friday -- <node> <cli.js> mcp` (→ `~/.config/devin/mcp_config.json`), `copilot mcp add friday -- …` (→ `~/.copilot/mcp-config.json`, Source: User), `codex mcp add friday -- …` (→ `[mcp_servers.friday]` in `config.toml`), `claude mcp add --scope user friday -- …` (→ `~/.claude.json`). Each tool's `mcp list`/`mcp get` showed the server. `claude mcp list` health check: **✓ Connected** (real initialize handshake; it skips servers in untrusted folders). `friday uninstall --all` removed it from all four. None of these commands needs a login.

**Hints decide in Codex (2026-12-23).** Codex 0.180.0, `codex exec` with nobody there, one call per Friday tool against a stand-in model. Without hints all nine were refused: "MCP tool call cancelled: interactive approval is unavailable in exec mode". A tool runs when it says it only reads, or that it neither replaces anything nor reaches out; a missing hint counts as the worst case. With honest hints seven run, and `teach` and `run_tool` are still refused. Claude Code 2.1.357, GitHub Copilot CLI and Gemini CLI 0.74.1 gave the same answers before and after: they go by their own permission settings. With nobody there, Claude Code and Copilot refuse Friday's tools until the user allows them (`--allowedTools mcp__friday`, `--allow-tool friday`), and Gemini CLI doesn't offer them outside `--approval-mode yolo`. Devin and VS Code not tried.

Not verified yet: whether each tool runs MCP servers outside the agent's command sandbox (the reason MCP matters for writes), and that a logged-in model actually calls the tools.

## Extra MCP servers and browser use (2026-12-15)
- `servers` in `friday.json` are registered with the same per-tool commands as Friday's own server (above), under their own name, and recorded in `friday.json` `mcp` as `<tool>/<name>`, so `sync` skips unchanged ones and only Friday's records are ever removed.
- Browser preset: npm `@playwright/mcp` (Microsoft), checked 2026-12-15 with `npm view @playwright/mcp version bin`: version 0.0.87, bin `playwright-mcp`. Started as `npx -y @playwright/mcp@latest` (its README's form). Not yet run inside each tool on a real machine (docs/local-testing.md 10.4); GUI apps need `npx` on the PATH they start with.
- Computer use: no server verified yet (R34).

## Subagents (2026-12-15)
Friday writes `~/.friday/agents/<name>.md` as `friday-<name>` in each tool's own format.
- **Claude Code:** `~/.claude/agents/<name>.md` (`$CLAUDE_CONFIG_DIR`), Markdown with front matter `name` and `description` required, `tools`, `model` and more optional; the folder is read recursively. Source: code.claude.com/docs/en/sub-agents.
- **Copilot CLI:** `~/.copilot/agents/<name>.agent.md` (`$COPILOT_HOME`); the file name is the agent's id, `description` required, `tools` like `[read, search]`, `model` optional, unknown fields warned about. It does not read `~/.claude/agents`. Source: `copilot help agents`, 1.0.126.
- **Codex:** `~/.codex/agents/<name>.toml` with `name`, `description`, `developer_instructions`; `model` and `model_reasoning_effort` optional. Source: Codex docs (agent configuration, subagents), CLI 0.177.4. Unverified: that `CODEX_HOME` moves this folder (Friday assumes it does, like the rest of Codex's config).
- **Devin:** `~/.config/devin/agents/<name>.md` (Windows `%APPDATA%\devin\agents\`), experimental; the file name is the id; front matter `description`, `model`, `allowed-tools` (alias `tools`), `max-nesting`. Source: docs.devin.ai/cli/subagents.
- Not verified on a real logged-in tool yet: that each one lists and starts `friday-<name>` (docs/local-testing.md 11).

## User hooks (2026-12-15)
`~/.friday/hooks/<name>/HOOK.md` is registered next to Friday's own session hooks, under each tool's event name (`HarnessSpec.hooks.names`), running `friday hook run <name> --tool <id>`, which passes stdin, stdout, stderr and the exit code through.
- **Claude Code:** `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `SessionEnd`, `PreCompact`; matcher on tool names `Bash`, `Edit`, `Write`, `Read`…; exit 2 blocks with stderr to the model.
- **Codex:** the same event names in `hooks.json`; shell commands match `Bash`, edits match `apply_patch|Edit|Write`; exit 2 or JSON `permissionDecision: "deny"` blocks; SessionStart and UserPromptSubmit take plain stdout or `additionalContext`. Codex asks the user to trust a new or changed hook.
- **Copilot CLI:** `sessionStart`, `userPromptSubmitted`, `preToolUse`, `postToolUse`, `agentStop`, `sessionEnd`, `preCompact`; matcher is a regex on the tool name; block with JSON `permissionDecision: "deny"`; `additionalContext` on userPromptSubmitted and postToolUse; fields are camelCase (`sessionId`, `toolName`, `toolArgs`). Source: `copilot help hooks`, 1.0.126.
- **Devin:** Claude-style names (no compaction event); matcher is a regex on `tool_name` (`exec`, `edit`, `write`, `apply_patch`, `read`, `grep`…); its docs block with exit 2. Unverified: the full list of tool names, and whether JSON deny works too.

## The prompt hook (2026-12-16)
Friday's own `prompt` event (`friday hook prompt --tool <id>`) adds a topic when the prompt names it.
- **Claude Code, Codex:** `UserPromptSubmit`, input field `prompt`; plain stdout is added as context. Codex treats the new hook as changed and asks the user to trust it again in `/hooks` before it runs. Sources: code.claude.com/docs/en/hooks, Codex hooks docs.
- **Copilot CLI:** no separate event: Friday's start context already rides on `userPromptSubmitted` (first prompt of a session), so topic matching runs there, on its `prompt` field, and later prompts get none. Source: docs.github.com Copilot CLI hooks reference.
- **Devin:** `UserPromptSubmit` in `~/.config/devin/config.json`. **Unverified**: the input field name. Friday reads `prompt`, then `userPrompt`, then `initialPrompt`, so any of the three works; check on a real session (docs/local-testing.md 14).
- Timeout 5 seconds in all three; the hook reads only local files, no model.

## Shell calls in transcripts (2026-12-15)

What `src/facts.ts` reads to count repeated commands. Built from hand-made fixtures; real sessions not checked yet (docs/local-testing.md 12).

- **Claude Code:** assistant `tool_use` parts `{id, name: "Bash", input: {command}}`; the result is a user `tool_result` part `{tool_use_id, is_error, content}`. `is_error: true` means it failed.
- **Codex:** `function_call` `{name: "shell" | "exec_command", call_id, arguments}` where `arguments` is a JSON string with `command` (an array like `["bash","-lc","npm test"]`) or `cmd`; `function_call_output` `{call_id, output}` where `output` is JSON with `metadata.exit_code`, or text with an `Exit code: N` line. Also `local_shell_call` with `action.command`. **Unverified** which of these each Codex version writes.
- **Copilot CLI and Devin:** read by shape only (a shell-like tool name with a `command`, `success: false` or `is_error` on the result). **Unverified** on real sessions; Devin's SQLite rows aren't read for this yet.

Hook inputs that name the model, from each tool's docs (2026-12-15), for R40: Claude Code gives `model` on SessionStart (may be missing after `/clear`) and has `PreModelSwitch`/`PostModelSwitch` (v2.1.251+, `from_model`, `to_model`; PostModelSwitch output reaches the model with the next request). Codex gives `model` (the active slug) in every hook's input, UserPromptSubmit included, and its `PreModelRequest`/`PostModelRequest` hooks can't add context. Copilot CLI's sessionStart and userPromptSubmitted inputs have no model field. Devin not checked. Sources: code.claude.com/docs/en/hooks, Codex hooks docs, docs.github.com Copilot CLI hooks reference.

## Detecting which tool ran `friday`

`src/source.ts`. Order: `--from` / `FRIDAY_SOURCE`, then the nearest ancestor process that is a known tool (`ps -A -o pid=,ppid=,args=`, one call; skipped on Windows, where a process query costs about a second), then env markers, then `cli`.

| Tool | Process (ancestor) | Env markers seen in commands it runs | Model |
|---|---|---|---|
| Devin | `devin`, `Devin.app`, `Windsurf` | `WINDSURF_CASCADE_TERMINAL`, `DEVIN_PROJECT_DIR` | `DEVIN_MODEL` |
| Codex | `codex`, `node …/@openai/codex/…` | `CODEX_THREAD_ID`, `CODEX_SANDBOX*`, `CODEX_MANAGED_BY_NPM` | `CODEX_MODEL` if set |
| Copilot | `copilot`, `node …/@github/copilot/…`, `GitHub Copilot.app` | `COPILOT_AGENT_SESSION_ID`, `COPILOT_CLI` (verified, copilot 1.0.122); `COPILOT_CLI_VERSION` (older reports) | `COPILOT_MODEL` if set |
| Claude Code | `claude`, `node …/@anthropic-ai/claude-code/…` | `CLAUDECODE=1`, `AI_AGENT=claude-code…` | `ANTHROPIC_MODEL` |
| VS Code (agent unknown) | `Code`, `Code Helper …` | `TERM_PROGRAM=vscode` | |

Verified: a real Claude Code session records `[claude · payments]`; inside `codex sandbox` (launched from Claude Code, so `AI_AGENT=claude-code` is inherited) it records `codex`.

## macOS / Windows paths

| Tool | macOS / Linux | Windows |
|---|---|---|
| Devin rules | `~/.config/devin/AGENTS.md` | `%APPDATA%\devin\AGENTS.md` |
| Copilot | `~/.copilot/` | `%USERPROFILE%\.copilot\` |
| Codex | `~/.codex/` | `%USERPROFILE%\.codex\` |
| Claude Code | `~/.claude/` | `%USERPROFILE%\.claude\` |
| Shared skills | `~/.agents/skills/` | `%USERPROFILE%\.agents\skills\` |
| Claude Code and Codex detection (2026-12-22) | On a work Mac with neither installed, `~/.claude` and `~/.codex` existed (VS Code reads `~/.claude/rules`; VS Code's Codex integration and Devin touch these folders), so install offered both. Detection now needs `~/.claude/projects` (Claude Code's transcripts) or `~/.codex/sessions`, or the binary on PATH. |
| VS Code user data (detection only) | `~/Library/Application Support/Code/User` (mac), `~/.config/Code/User` | `%APPDATA%\Code\User` |

## Activity sources (2026-12-14)

- **GitHub search** (verified live with gh 2.x): `gh api -X GET search/issues -f q='is:pr author:@me'` works without knowing the login. Each item has `html_url`, `number`, `title`, `state` (`open`/`closed`), `draft`, `created_at`, `updated_at`, `closed_at`, `repository_url` (`https://api.github.com/repos/<owner>/<repo>`) and, for PRs, `pull_request.merged_at`. Qualifiers used: `author:@me`, `review-requested:@me`, `reviewed-by:@me`, `assignee:@me`, `updated:>=YYYY-MM-DD`. Search is rate-limited to 30 requests a minute; one poll makes five. GitHub Enterprise: `--hostname <host>` (`activity.github.host`), not checked against a real GHES.
- **Jira Cloud** (from Atlassian's docs, not checked against a live site): `GET /rest/api/3/search/jql?jql=...&fields=...&maxResults=100`, Basic auth with `email:api_token`. The older `/rest/api/3/search` is being removed. Descriptions come as ADF (JSON), flattened to text by `adfText`. `fields.status.statusCategory.key` is `new`, `indeterminate` or `done`.
- **Saved tools as sources** (2026-12-14, tested in the container against this repo's GitHub with `gh api repos/<repo>/commits`): a tool printing one JSON object per line was polled into the activity log; the five commits' raw JSON was 24,327 bytes, the tool's output 1,257. Node's built-in `fetch` (Node 22+) needs no packages; `redirect: 'manual'` exposes a redirect to a sign-in page as a 3xx, which the scaffold treats as an expired session (exit 3). Cookie sign-in against a real internal app is in local-testing 9.3.
- **Jira Data Center / Server** (from docs, not checked): `GET /rest/api/2/search`, `Authorization: Bearer <personal access token>`; descriptions are plain text or wiki markup.

## Cross-tool overlaps to remember

- Devin reads `~/.claude/CLAUDE.md`, so Friday writes Claude Code memory to `~/.claude/rules/` to avoid double-loading in Devin (verified: `devin rules list` doesn't show `rules/`).
- Devin, Copilot and Codex all read `~/.agents/skills`, so skills are installed there once. Devin also imports `~/.copilot/skills` and `~/.codex/skills`, so Friday never writes those.
- VS Code can load `~/.claude/rules` for some harnesses. If Copilot in VS Code shows Friday twice, keep only one of copilot or claude on that machine.
- Codex and Copilot both read a repo's `AGENTS.md`/`CLAUDE.md`. That's project territory and Friday stays out of it.

## Getting each tool's terminal command (2026-12-22)

Background work runs these. Install commands are from each tool's own docs; none was run here except the npm packages of Codex and Copilot. `headless.cli` in `src/harnesses/builtin.ts` holds what setup shows.

| Tool | Install (macOS, Linux) | Install (Windows) | Sign in | Signed in? |
|---|---|---|---|---|
| Devin | `curl -fsSL https://cli.devin.ai/install.sh \| bash`, `brew install --cask devin-cli` | `irm https://static.devin.ai/cli/setup.ps1 \| iex` | `devin auth login` | `devin auth status` exists; its exit code isn't documented, so it isn't used |
| Copilot | `curl -fsSL https://gh.io/copilot-install \| bash`, `brew install --cask copilot-cli`, `npm install -g @github/copilot` | `winget install GitHub.Copilot` | `copilot login` | No command for it (1.0.129) |
| Codex | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh`, `brew install --cask codex`, `npm install -g @openai/codex` | `irm https://chatgpt.com/codex/install.ps1 \| iex` | `codex login` | `codex login status` exits 1 when not (run, 0.179.0) |
| Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | `irm https://claude.ai/install.ps1 \| iex` | `claude auth login` | `claude auth status` exits 1 when not (run) |

Sources: docs.devin.ai/cli and /cli/reference/commands; docs.github.com "Installing GitHub Copilot CLI"; the README in `@openai/codex` 0.179.0; code.claude.com/docs/en/troubleshoot-install. On enterprise plans with the option on, Devin Desktop adds the command itself ("Install Devin CLI" in its Command Palette). Claude Code's VS Code extension carries a private copy that isn't on the PATH.

## Background work without the command (2026-12-23)

Where the command is inside the app (`headless.cli.inside`). From docs and issues; none was run.

| Harness | Place | Source |
|---|---|---|
| Devin Desktop | Mac: `/Applications/Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin`; Windows and Linux: the same below `resources/app` of the install folder | docs.devin.ai, air-gapped install |
| ChatGPT app (Codex) | Mac: `ChatGPT.app/Contents/Resources/codex-cli/bin/codex`, before 26.924 `…/Resources/codex`; Windows: not documented | codex-host issue 395 |
| Claude Code | The VS Code extension: `~/.vscode/extensions/anthropic.claude-code-<version>/resources/native-binary/claude`; the docs name the copy, not the folder. The desktop app's isn't documented | code.claude.com/docs/en/vs-code |
| Copilot | None. VS Code's `copilot` only installs the CLI when it is first used | its own file |

Schedules on the user's computer (`schedule`). All need the app open, and all can be turned off by the user or their company.

| App | How a task is made | Limits | Source |
|---|---|---|---|
| Claude Desktop | Asked for in a local session in the Code tab | One missed run is made up. "Always allow" is kept per task | code.claude.com/docs/en/desktop-scheduled-tasks |
| ChatGPT app | Asked for in a chat | A run follows the chat's sandbox and approvals | learn.chatgpt.com/docs/automations |
| VS Code | Asked for in agent mode (`configureAutomation`); `chat.automations.enabled` | | code.visualstudio.com/docs/agents/run/automations |
| Devin | None on the computer: its schedules run in Devin's cloud, where `~/.friday` isn't | | docs.devin.ai |

Handing jobs to a chat, run with the real commands against a stand-in model (Claude Code 2.1.357, Codex 0.180.0, Copilot 1.0.129), each by command and by MCP, in a chat and as a scheduled run:

- All three did two jobs to the end each way, with the exceptions below. Afterwards the catch-up was gone from what Friday reads of the chat, and the messages around it were there.
- Output passed on whole: 20 KB at least (Copilot cuts first). A part is 15 KB.
- **Claude Code** asks about a command with `{"` in it, in a heredoc too, whatever is allowed. `Bash(<friday> job:*)` with `--permission-mode acceptEdits`, or the two MCP tools allowed, gets through unattended.
- **Codex** in `exec` cancels `finish_job` (`destructiveHint`), and runs `friday job done` in `workspace-write`, with the writable root Friday adds.
- **What each keeps of a command's output:** Claude Code `tool_result` in a user line; Codex `custom_tool_call_output` and `function_call_output`; Copilot `tool.execution_complete.data.result.content`; Antigravity and Devin a line of their own; VS Code nothing, only the command.

## Running a harness without the person's own instructions (verified 2026-12-23)

For `scripts/try-wording.mjs`. Real CLIs against a fake local model server, reading what each request held; throwaway HOME, no login.

| Harness | Keeps the person's own files out | Does not |
|---|---|---|
| Claude Code 2.1.357 | `--setting-sources project` with `--strict-mcp-config`, in a folder outside the home folder. The sign-in still counts. | The same flags in a folder inside the home folder: it walks up and finds `~/.claude/CLAUDE.md` and `~/.claude/rules`. |
| Codex 0.180.0 | Another `CODEX_HOME`, which needs a sign-in of its own (`codex login status` exits 1 without one). | `--ignore-user-config` and `-c project_doc_max_bytes=0`: the global `AGENTS.md` is sent either way. |
| Copilot CLI 1.0.129 | Another `COPILOT_HOME`, or `--no-custom-instructions`, which drops the project's files too. | |
| Devin | Not run. Its docs say the settings follow XDG and the sign-in is in `XDG_DATA_HOME`, so `XDG_CONFIG_HOME` should move the one and not the other. The script asks `devin rules show AGENTS` first and stops if that isn't so. | |

## Gemini CLI and opencode (verified 2026-12-23)

Real CLIs with a throwaway HOME against a stand-in model server, reading what each request held. No login. Each also has shipped docs that agree.

| | Gemini CLI 0.74.1 | opencode 1.19.6 |
|---|---|---|
| Global instructions | `~/.gemini/GEMINI.md` (`GEMINI_CLI_HOME`); Antigravity reads the same file | `~/.config/opencode/AGENTS.md` (`XDG_CONFIG_HOME`) |
| Skills | `~/.agents/skills` | `~/.agents/skills` (`opencode debug skill` lists them) |
| MCP | `gemini mcp add -s user`; connects in trusted folders; not offered in a run without a terminal in its default mode | `opencode mcp add` writes one and no command removes it, so Friday doesn't |
| Hooks | `~/.gemini/settings.json`, Claude's shape with its own names: `SessionStart`, `BeforeAgent`, `BeforeTool`, `AfterTool`, `AfterAgent`, `SessionEnd`, `PreCompress`. **Timeouts are milliseconds** | JavaScript plugins, so none |
| Chats | `~/.gemini/tmp/<project>/chats/session-<time>-<first 8 of the id>.jsonl`; the project's folder is in `.project_root` beside `chats/`. Hook text is inside the user's turn, between `<hook_context>` marks | a SQLite file of its own, not read |
| Without a terminal | prompt on stdin, `--approval-mode plan -e none`; it still reads `GEMINI.md` and saves the session, in a `friday-job-*` project that Friday ignores | not used; it waits for stdin to close |

**Who can still use Gemini CLI (read 2026-12-23).** On June 18, 2026 it stopped working for free, Google AI Pro and Google AI Ultra accounts, which Google moved to Antigravity CLI (`agy`). It still works with a Gemini Code Assist Standard or Enterprise license, or a paid Gemini or Vertex API key. Google stopped selling new Standard and Enterprise subscriptions on October 9, 2026, and the last renewals are January 31, 2027 (yearly) and December 31, 2027 (monthly). Sources: developers.googleblog.com "Transitioning Gemini CLI to Antigravity CLI", the README shipped with 0.74.1, docs.cloud.google.com/gemini/docs/deprecations/features. Antigravity CLI wasn't run here.

Not tried: a signed-in run, Windows and Mac by hand.

## Antigravity (its engine run 2026-12-23; the command `agy`, the app and the editor not)

Google's app, its editor and the command `agy` (Antigravity CLI) are one engine. `agy` comes only from Google's own site, which the machine this was built on can't reach. Google also publishes the engine by itself, inside its Python package `google-antigravity` on PyPI (0.1.24, `localharness`). That was run in throwaway homes against a stand-in model, reading what each request held. The package turns on less than `agy` does, so the last column says how each part is known.

| | Antigravity | Known from |
|---|---|---|
| Global instructions | `~/.gemini/GEMINI.md` reaches the model whole, as the user's global rule. Also `AGENTS.md` there, the same two in `~/.gemini/config/`, and `~/.gemini/config/rules/*.md`. Each file is cut at 24,000 bytes; all share 20,000 tokens | run, with rules turned on; the rest from docs |
| Beside Gemini CLI | both read that file. Gemini CLI 0.74.1 and the engine in one home each got one part, worded for both. `~/.gemini` alone says neither is there: Gemini CLI is `projects.json` or `gemini`, Antigravity is `antigravity*` folders or `agy` | run |
| Skills | `~/.agents/skills`: Friday's skills are listed to the model | the format run; that `agy` looks there, docs |
| MCP | the engine starts `friday mcp`, lists its tools by name only, and `remember` works through `call_mcp_tool`. `agy mcp add <name> -- <command>` writes `~/.gemini/config/mcp_config.json` | the server run; the command, docs |
| Subagents | `~/.gemini/config/agents/<name>.md` with `name`, `description`, `subagent: true`, `mainAgent: false` and `tools`. Without `tools` one can only read, so Friday writes them unless the file has `antigravity.tools` | docs, and the guide inside the engine |
| Hooks | `~/.gemini/config/hooks.json`: `{"<name>": {"<event>": [...]}}`. A plain list of handlers for `SessionStart`, `PreInvocation`, `PostInvocation` and `Stop`, with `matcher` around them for `PreToolUse` and `PostToolUse`. Timeouts are seconds, 30 by default. No event for the end of a chat. A matcher has to match the whole name | docs, and the guide inside the engine; the Python package doesn't load the file |
| What a hook is given | `conversationId`, `cwd`, `workspacePaths`, `modelName`, `lastUserInput`, `invocationNum`; `PreInvocation` runs before every model call, so Friday answers only the first (0) | same |
| What it takes back | JSON: `{"injectSteps": [{"systemMessage": {"systemMessage": "..."}}]}` adds text, `{"decision": "deny", "reason"}` stops a tool call, `{"decision": "continue", "reason"}` keeps it going at `Stop`. `{}` before a tool means the usual permission checks. Exit 2 blocks nothing, so Friday turns it into those | same |
| Chats | `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/`, and the same under `antigravity` (app, and the Python package) and `antigravity-ide` (editor). `transcript.jsonl` **cuts long messages** (`truncated_fields`); `transcript_full.jsonl` beside it doesn't, so Friday reads that | run |
| A line in one | `type` `USER_INPUT` (the words inside `<USER_REQUEST>`) or `PLANNER_RESPONSE`, `content`, `status` | run |
| A subagent's chat | has a folder of its own and starts with a `SYSTEM_MESSAGE` from the chat that sent it. Not the user's, so Friday skips it | run |
| The folder of a chat | in no line except a command's `Cwd`. Friday keeps the one its hook saw (`.cache/chat-folders.json`), else takes the first command's | run |
| Inside a command it runs | `ANTIGRAVITY_AGENT=1`, `ANTIGRAVITY_CONVERSATION_ID=<id>`; `save-conversation --session` finds the chat by it | run |
| Background work | `agy -p` exists. Not used: its chats don't say which are Friday's own | docs |

People reported in August 2026 that the app (2.5.0) and the editor (2.1.1) ran no hooks at all, only `agy` did (discuss.ai.google.dev, topics 176814 and 178288). Without hooks Friday's instructions, skills, MCP and saved chats still work; project notes at the start don't.

On its first run `agy` offers to bring over Gemini CLI's settings, which can copy Friday's hooks for Gemini CLI. Friday takes those out of Antigravity's file on the next sync.

Only `agy` itself, signed in, can show: that it finds the skills, subagents, MCP server and hooks where the docs say; that the first message of a chat gets project notes; and that a `pre-tool` hook with exit 2 stops a command.
