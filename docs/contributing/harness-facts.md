# Harness facts

What each harness reads, writes and offers, and how that is known. Several of these things change every month, so each fact says where it's from: the harness was run, or its documentation says so. "Run" mostly means the real program in a throwaway home without a sign-in, often against a stand-in model that shows what it was sent. What nobody has checked is marked **open** and has a test in [testing](testing.md).

When a harness changes, fix its entry in `src/harnesses/builtin.ts` and this page. For what a user needs to know, there's [Harnesses](../harnesses.md).

- [At a glance](#at-a-glance)
- [Devin](#devin)
- [GitHub Copilot](#github-copilot)
- [Codex](#codex)
- [Claude Code](#claude-code)
- [Gemini CLI](#gemini-cli)
- [Antigravity](#antigravity)
- [opencode](#opencode)
- [Across harnesses](#across-harnesses)

## At a glance

| | Chats are in | The harness keeps them | A hook is told the model |
|---|---|---|---|
| Devin, terminal | `~/.local/share/devin/cli/sessions.db` | open | no; `DEVIN_MODEL` if set |
| Devin, desktop and cloud | encrypted, or not on the computer | | no |
| Copilot, terminal | `~/.copilot/session-state/<id>/events.jsonl` | until deleted | no; `COPILOT_MODEL` if set |
| Copilot, VS Code | JSONL in VS Code's user data | open | no |
| Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | no cleanup documented | yes, in every hook |
| Claude Code | `~/.claude/projects/<folder>/<id>.jsonl` | 30 days (`cleanupPeriodDays`, 0 keeps them) | when a chat starts |
| Gemini CLI | `~/.gemini/tmp/<project>/chats/*.jsonl` | open | |
| Antigravity | `~/.gemini/antigravity*/brain/<id>/…` | open | yes |
| opencode | a SQLite file; Friday doesn't read it | | no hooks |

Getting the terminal command, which background work needs. The lines are from each one's documentation; only the npm ones were run.

| | macOS and Linux | Windows | Sign in | Is it signed in? |
|---|---|---|---|---|
| Devin | `curl -fsSL https://cli.devin.ai/install.sh \| bash` or `brew install --cask devin-cli` | `irm https://static.devin.ai/cli/setup.ps1 \| iex` | `devin auth login` | `devin auth status`; its exit code isn't documented, so it isn't used |
| Copilot | `curl -fsSL https://gh.io/copilot-install \| bash`, `brew install --cask copilot-cli` or `npm install -g @github/copilot` | `winget install GitHub.Copilot` | `copilot login` | no command (1.0.129) |
| Codex | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh`, `brew install --cask codex` or `npm install -g @openai/codex` | `irm https://chatgpt.com/codex/install.ps1 \| iex` | `codex login` | `codex login status` exits 1 when not (run) |
| Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | `irm https://claude.ai/install.ps1 \| iex` | `claude auth login` | `claude auth status` exits 1 when not (run) |

Devin's desktop app can add its command ("Install Devin CLI" in its Command Palette), and does so by itself where a company turned that on. Claude Code's VS Code extension has a copy of its own that isn't on the PATH.

## Devin

Terminal and desktop. Run: 3000.16.16. Documentation: docs.devin.ai (`/cli/extensibility/rules`, `/skills/overview`, `/mcp/configuration`, `/hooks/overview`, `/hooks/lifecycle-hooks`, `/cli/subagents`, `/reference/commands`, `/reference/configuration/read-config-from`).

**Instructions.** `~/.config/devin/AGENTS.md` (Windows `%APPDATA%\devin\`), always on; `AGENT.md` works too. Run: `devin rules list` shows it. It also reads `~/.claude/CLAUDE.md` as it is, without resolving imports, but not `~/.claude/rules/`. Then `~/.devin/rules/*.md` and `~/.devin/global_rules.md`. `read_config_from` in its `config.json` turns these imports off.

**Skills.** `~/.agents/skills/`, `~/.config/devin/skills/`, `~/.config/cognition/skills/`, `~/.codeium/<channel>/skills/`, `~/.kiro/skills/`, and those of Copilot and Codex (from `~/.codex`, whatever `CODEX_HOME` says). Run: Friday's show in `devin skills list`.

**MCP.** `devin mcp add -s user <name> -- <command>` writes `~/.config/devin/mcp_config.json` (since 3000.3; `config.json` before).

**Hooks.** Under `hooks` in `~/.config/devin/config.json`, in Claude Code's form. Events: `PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `Stop`, `PostCompaction`, `SessionStart`, `SessionEnd`. None before a chat is shortened. `hookSpecificOutput.additionalContext` adds text at `SessionStart`, `UserPromptSubmit` and `PostToolUse`. Exit 2 blocks.

- Input has `session_id`, and `source` or `reason`, but no folder and no transcript. `DEVIN_PROJECT_DIR` is set.
- It also runs the hooks in `~/.claude/settings.json`. Friday's Claude Code hooks notice that and act once.
- On December 22 a chat in a new window on a work Mac started without `SessionStart`, while another had it. So Friday sends the start notes with the first message when that hook didn't run.
- When an event has several hook groups, the documentation doesn't say how their answers combine.
- **Open:** the name of the field with the message (Friday tries `prompt`, `userPrompt`, `initialPrompt`), the full list of tool names (`exec`, `edit`, `write`, `apply_patch`, `read`, `grep`…), and whether blocking by JSON works.

**Subagents.** `~/.config/devin/agents/<name>.md` (experimental). Fields: `description`, `model`, `allowed-tools` or `tools`, `max-nesting`.

**Without a terminal.** `devin -p --prompt-file <file> --permission-mode normal --respect-workspace-trust false`. Without that last part it refuses folders it doesn't trust. An older version took the prompt from the input; a newer one refused that on December 21. No setting for effort. `devin models list` needs a sign-in, so Friday ships no names. Such runs are saved as chats, and Friday skips those in its own `friday-job-*` folders. `devin -p` runs shell commands only with `--permission-mode dangerous`.

**Chats.** Run, signed in: a SQLite file with the tables `sessions` (`id`, `working_directory`, `model`, `title`, `main_chain_id`, times, `hidden`), `message_nodes` (`node_id`, `parent_node_id`, `chat_message`) and `prompt_history`. `chat_message` is JSON: `role`, `content`, `tool_calls`, `thinking`, `metadata`. What the person typed has `is_user_input: true`. The active branch goes from `main_chain_id` up through the parents and starts with system messages. Newer tables: `subagent_heads`, `tool_call_state`, `message_search`. The desktop app's history appears to be encrypted. `devin list --format json` lists chats. `devin acp` could replay them, but failed without a sign-in. **Open:** where the file is on Windows, and that a hook's `session_id` is the id in it.

**Sandbox.** Off unless started with `--sandbox`. What it may write then comes from `permissions.allow` (`Write(...)`). Friday doesn't change it. **Open:** how to name a folder in the home there.

## GitHub Copilot

VS Code, terminal and desktop app. Run: terminal 1.0.121 to 1.0.129. Documentation: `copilot help config|hooks|environment|agents`, microsoft/vscode-docs (`docs/agents/reference/*`, approved December 2), docs.github.com.

VS Code's Copilot agent and the desktop app use the terminal's runtime and `~/.copilot`. `gh copilot` is the same program. The app also has a field for "App instructions", which Friday can't write. **Open:** the documentation doesn't say outright that the app reads `~/.copilot/instructions`.

**Instructions.** `~/.copilot/copilot-instructions.md` and `~/.copilot/instructions/**/*.instructions.md` (`COPILOT_HOME` moves both). Run: `copilot instruction list` shows Friday's file. `COPILOT_CUSTOM_INSTRUCTIONS_DIRS` adds folders. The terminal ignores VS Code's `chat.instructionsFilesLocations`. In a project it reads `.github/copilot-instructions.md`, `.github/instructions/**`, `AGENTS.md`, `CLAUDE.md` and `.claude/rules/**`, which Friday never writes. `~/AGENTS.md` isn't read.

**Skills.** `~/.agents/skills/` or `~/.copilot/skills/`. Run: Friday's are listed.

**MCP.** `copilot mcp add <name> -- <command>` writes `~/.copilot/mcp-config.json`. VS Code's own `mcp.json` is for the editor only.

**Hooks.** `~/.copilot/hooks/*.json` (`{"version": 1, "hooks": {…}}`), or `hooks` in `settings.json`. Events: `sessionStart`, `sessionEnd`, `userPromptSubmitted`, `preToolUse`, `postToolUse`, `preCompact`, `subagentStart`, `subagentStop`, `agentStop`. Claude Code's names work too and then use its field names.

- Fields are `sessionId`, `cwd`, `toolName`, `toolArgs`. Commands are in `command`, `bash` and `powershell`; PowerShell needs `& ` before a quoted path.
- `additionalContext` works at `userPromptSubmitted` and `postToolUse`. December's documentation adds `sessionStart` (**open**). So Friday's notes come with the first message, given both at the top level and under `hookSpecificOutput`.
- A tool call is blocked with `permissionDecision: "deny"` or exit 2.
- VS Code has two targets. **Copilot** reads `~/.copilot/hooks`; its documentation names only `postToolUse` for added text. **Local**, the default on a work Mac, runs hooks in the extension with `command` and overrides per system. There only `SessionStart` can add text, so Friday registers `sessionStart` too. `chat.hookFilesLocations` is for Local only.
- One hook failed there with `EAGAIN` when it read its input at once. Friday reads it as a stream.
- **Open:** that `sessionId` names the folder in `session-state`.

**Subagents.** `~/.copilot/agents/<name>.agent.md`, with `description` required, `tools` like `[read, search]`, and `model`. Doesn't read `~/.claude/agents`.

**Without a terminal.** `copilot -p <prompt> -s --no-custom-instructions --disable-builtin-mcps --available-tools none --no-auto-update`. Without `--available-tools` the model was offered 30 tools: a shell, editing, and all of Friday's. `none` isn't the name of any, so none is left (run, 1.0.30 and 1.0.129). The prompt is an argument, which Windows cuts at about 30,000 characters, so a longer batch goes to the next harness or is made smaller. On Windows Friday starts the script behind `copilot.cmd` with Node, never through `cmd.exe`, so nothing in a prompt can run as a command. Such runs are saved as chats and skipped by their folder. **Open:** a real run as the learner, and whether text on the input is taken as the prompt.

**Models.** `--model auto`, shown as Copilot Fusion, picks per request; `--auto-tier` takes `balance` or `intelligence`. `efficiency` was refused on December 21, though the help still lists it. `--reasoning-effort` goes from `none` to `max`, depending on the model; `--context`, `--max-ai-credits` (30 at least). `copilot help config` lists model names without a sign-in, with no price or context.

**Chats.** One JSON object a line: `{type, data, id, timestamp, parentId}`. `user.message` has what was typed in `data.content`; `assistant.message` has `content` and `toolRequests`. `workspace.yaml` beside it has the folder and the client. Commands it runs see `COPILOT_AGENT_SESSION_ID` (the folder's name), `COPILOT_CLI`, `COPILOT_CLI_PATH`, `COPILOT_CLI_BINARY_VERSION`. In `-p` runs `save-conversation --session` was refused even when allowed; why is **open**.

**Chats in VS Code.** Under `Code` or `Code - Insiders` in the user data folder (macOS `~/Library/Application Support/`, Linux `~/.config/`, Windows `%APPDATA%\`): `User/workspaceStorage/*/chatSessions/` and `User/globalStorage/emptyWindowChatSessions/`, also in profiles. Run on real ones. The first record, `kind: 0`, has `v.requests[]` with `message.text` and `response[]`; visible answers have no `kind` of their own. Later records can be over 100 MB and aren't read. Older versions left event logs in `GitHub.copilot-chat/transcripts/`, whose ids can repeat, so Friday keeps them apart by path.

**What a company can switch off.** `chat.mcp.access`, `allowedMcpServers`, and the policies `ChatMCP`, `ChatHooks`, `ChatAllowManagedHooksOnly` and `ChatStrictPluginOnlyCustomization`. The last one blocks a person's own instructions, skills and MCP.

## Codex

Run: 0.171 to 0.180. Documentation: learn.chatgpt.com/docs (`agent-configuration/agents-md`, `agent-configuration/subagents`, `build-skills`, `hooks`), developers.openai.com/codex/memories.

**Instructions.** `AGENTS.override.md` in `CODEX_HOME` (`~/.codex`) if it has content, otherwise `AGENTS.md`. Only one of them. All instructions together stop at 32 KB (`project_doc_max_bytes`).

**Skills.** `~/.agents/skills`. Their names and descriptions get about 2% of the context.

**MCP.** `codex mcp add <name> -- <command>` writes `[mcp_servers.<name>]` in `config.toml`. With nobody there to approve, Codex goes by the tool's hints. Run with 0.180: without hints all nine of Friday's tools were refused. With honest ones seven run, and `teach` and `run_tool` are refused. A missing hint counts as the worst case.

**Hooks.** `hooks.json` in `CODEX_HOME`, or `[hooks]` in `config.toml`. Claude Code's form and names, plus `PostCompact` and `SubagentStart`/`Stop`. **A new or changed hook runs only after the person trusts it in `/hooks`.** Run with 0.174: the start notes reach the model and the end hook finds the chat.

- `SessionEnd` has 1 second by default and 3 at most. `SessionStart` output over about 2,500 tokens is cut.
- Input: `session_id`, `transcript_path`, `cwd`, `model`, `source` or `trigger`; `prompt` at `UserPromptSubmit`. Plain text on the output is added too.
- Shell commands match `Bash`, edits `apply_patch|Edit|Write`. Exit 2 or `permissionDecision: "deny"` blocks.
- Its `PreModelRequest` and `PostModelRequest` hooks can't add text.

**Subagents.** `~/.codex/agents/<name>.toml` with `name`, `description`, `developer_instructions`, and `model` and `model_reasoning_effort` if wanted. **Open:** that `CODEX_HOME` moves them.

**Without a terminal.** `codex exec --ephemeral --skip-git-repo-check --sandbox read-only --color never -o <file>`, prompt on the input, with four settings that take away Friday's server, the shell and the web search:

`-c mcp_servers.friday.command="friday" -c mcp_servers.friday.enabled=false -c features.shell_tool=false -c web_search="disabled"`

- Run, 0.132, 0.158 and 0.180: before, 28 tools, and a model could save to Friday's memory by itself. After, 11, which reach nothing outside the run: planning, subagents, looking at a picture.
- `enabled=false` alone stops Codex when Friday's server isn't set up there, so a command goes with it. A version that doesn't know a setting ignores it. `-c web_search` is called deprecated in 0.180, but still works; `--web-search` is missing in older versions.
- A company's `requirements.toml` that turns the shell on wins. The run still works, and `--sandbox read-only` holds.
- Other MCP servers the person added still load. No setting turns them all off and keeps the person's model settings.

Also `-m <model>`, `-c model_reasoning_effort=<level>`. `--ephemeral` saves no chat. `codex debug models` prints all models as JSON without a sign-in, with context and efforts but no prices. **Open:** a real run as the learner.

**Its own memory.** Off by default. In `memories/` or `memories_v2/` in `CODEX_HOME`: `MEMORY.md`, `memory_summary.md`.

**Chats.** Not documented. Run on 331 real files: the first line's `session_meta.payload.source` is an object `{subagent: …}` for threads Codex started itself (its approval checks, or agents), and a word like `vscode` for the person's own. Attached files come first in the message, under `# Files mentioned by the user:`, up to `## My request:`; Friday keeps only the request. Pasted text under `# Files pasted by the user:` stays. A chat that is picked up later goes on in `rollout-<time>-<id>_<page>.jsonl`. Commands it runs see `CODEX_THREAD_ID`, `CODEX_SESSION_ID`, `CODEX_SANDBOX` and `CODEX_VERSION`.

**Sandbox.** By default only the project and temporary folders can be written. `[sandbox_workspace_write] writable_roots` adds more. Permission profiles replace that and can't be combined with it. Run on Linux: without the entry `friday remember` fails, with it the note is saved and other folders are still refused, and after uninstalling it fails again. To try that by hand, use `codex sandbox -c sandbox_mode="workspace-write"`; without the option it follows profiles. **Open:** the form of the path on Windows.

## Claude Code

Run: 2.1.337 to 2.1.357. Documentation: code.claude.com/docs (`memory`, `skills`, `hooks`, `mcp`, `sessions`, `sub-agents`, `cli-reference`, `setup`, `troubleshoot-install`).

**Instructions.** `~/.claude/CLAUDE.md` and `~/.claude/rules/*.md`, with imports. `CLAUDE_CONFIG_DIR` moves everything.

**Skills.** `~/.claude/skills/<name>/SKILL.md`. Don't call one `synced`.

**MCP.** `claude mcp add --scope user` writes `~/.claude.json`. Run: `claude mcp list` says Connected.

**Hooks.** Under `hooks` in `~/.claude/settings.json`: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `SessionEnd`, `PreCompact`. Plain output or `additionalContext` adds text, up to 10,000 characters. Exit 2 blocks. Input has `session_id`, `transcript_path`, `cwd`, and `source`, `trigger` or `reason`; `SessionStart` also `model`, as text or an object, sometimes missing after `/clear`. `SessionEnd` gets 1.5 seconds unless the hook asks for more; Friday asks for 10. Nothing runs until the folder is trusted. Since 2.1.251 there are `PreModelSwitch` and `PostModelSwitch`, and what the second prints reaches the model with the next request. Run: the model answered from a start note, and the end hook found the chat.

**Subagents.** `~/.claude/agents/<name>.md`, `name` and `description` required, `tools` and `model` if wanted. Folders inside are read too.

**Without a terminal.** `claude -p --no-session-persistence --tools "" --safe-mode --output-format text`, prompt on the input. Safe mode leaves out every MCP server, also a company's, and hooks, skills and instructions. `--strict-mcp-config` did it until 0.11.2, but Claude Code stops there with "You cannot use --strict-mcp-config when an enterprise MCP config is present" when a company manages the servers. Versions before 2.1.169 don't know safe mode, so they get the old command. Run with 2.1.111, 2.1.168, 2.1.169 and 2.1.357, and with a company's `managed-mcp.json`. **Open:** a sign-in that a company's settings file provides. `--model` takes `haiku`, `sonnet`, `opus`, `fable` or a full name; `--effort` from `low` to `max`; `--fallback-model`. No command lists models, so Friday ships these names with list prices. Run, signed in: Haiku turned a 4 MB chat into notes in 18 seconds.

**Its own memory.** `~/.claude/projects/<project>/memory/*.md`.

**Chats.** Not documented, and changing. The folder is the project's path with `/` and `_` as `-`. A line is `{type, message: {role, content}}`; messages typed while it works are `attachment` lines of the type `queued_command` with `origin.kind: "human"`. To skip: `isMeta`, `isSidechain`, `isCompactSummary`, `isApiErrorMessage`, `model: "<synthetic>"`, the types `api-request*`, text that starts with a tag like `<command-name>`, "[Request interrupted by user", and files with `entrypoint: "sdk-cli"`, which nobody typed. Subagents have files of their own in `<session>/subagents/`. Commands it runs see `CLAUDE_CODE_SESSION_ID`.

## Gemini CLI

Run: 0.74.1 on December 23. **Open:** a signed-in chat, Mac and Windows.

Since June 18, 2026 it no longer works for free, Google AI Pro and Ultra accounts, which Google moved to Antigravity. It still works with a paid Gemini or Vertex key, or a Gemini Code Assist Standard or Enterprise license. Those haven't been sold since October 9; the last renewals are January 31, 2027 (yearly) and December 31, 2027 (monthly). Sources: "Transitioning Gemini CLI to Antigravity CLI" on developers.googleblog.com, its README, docs.cloud.google.com/gemini/docs/deprecations/features.

- **Instructions:** `~/.gemini/GEMINI.md` (`GEMINI_CLI_HOME`), the same file Antigravity reads. **Skills:** `~/.agents/skills`.
- **MCP:** `gemini mcp add -s user`. Connects in trusted folders. Without a terminal, tools are offered only with `--approval-mode yolo`.
- **Hooks:** `~/.gemini/settings.json` in Claude Code's form, with names of its own: `SessionStart`, `BeforeAgent`, `BeforeTool`, `AfterTool`, `AfterAgent`, `SessionEnd`, `PreCompress`. **Timeouts are in milliseconds.**
- **Chats:** `~/.gemini/tmp/<project>/chats/session-<time>-<id>.jsonl`. The project's folder is in `.project_root`. Text from hooks sits in the person's message, between `<hook_context>` marks.
- **Without a terminal:** prompt on the input, `--approval-mode plan -e none`. The model is offered 10 tools: reading, notes in its own plan folder, and a web search that no option turns off (run). It reads `GEMINI.md` and saves the chat, in a project that Friday skips.

## Antigravity

Google's app, its editor and the command `agy` share one engine. `agy` comes only from Google's site, which couldn't be reached where this was built. The engine is also in Google's Python package `google-antigravity` (0.1.24), and that was run on December 23. The package turns on less than `agy` does. The rest is from antigravity.google/docs and the guide inside the engine.

- **Instructions** (run): `~/.gemini/GEMINI.md` reaches the model whole. Documentation adds `AGENTS.md` there, the same two in `~/.gemini/config/`, and `~/.gemini/config/rules/*.md`. A file is cut at 24,000 bytes, and all share 20,000 tokens.
- **Telling it from Gemini CLI** (run): `~/.gemini` alone says nothing. Gemini CLI leaves `projects.json`, Antigravity folders called `antigravity*`. In one home, each got one part of the file, worded for both.
- **Skills:** `~/.agents/skills`. The format was run; that `agy` looks there is documentation.
- **MCP:** the engine starts `friday mcp` and `remember` works (run). `agy mcp add <name> -- <command>` writes `~/.gemini/config/mcp_config.json` (documentation).
- **Subagents:** `~/.gemini/config/agents/<name>.md` with `name`, `description`, `subagent: true`, `mainAgent: false`, `tools`. Without `tools` one can only read, so Friday writes them unless the file sets `antigravity.tools`.
- **Hooks:** `~/.gemini/config/hooks.json`: `{"<name>": {"<event>": […]}}` with `SessionStart`, `PreInvocation`, `PostInvocation`, `Stop`, and `PreToolUse` and `PostToolUse` with a `matcher` that must match the whole name. Timeouts are in seconds, 30 by default. No event for the end of a chat.
  - Input: `conversationId`, `cwd`, `workspacePaths`, `modelName`, `lastUserInput`, `invocationNum`. `PreInvocation` runs before every model call, so Friday answers only the first.
  - Answers are JSON: `{"injectSteps": [{"systemMessage": {"systemMessage": "…"}}]}` adds text, `{"decision": "deny", "reason"}` stops a tool call, `{"decision": "continue", "reason"}` keeps it going at `Stop`. Exit 2 blocks nothing, so Friday turns it into those.
- **Chats** (run): `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/`, and the same under `antigravity` (app) and `antigravity-ide` (editor). `transcript.jsonl` cuts long messages; `transcript_full.jsonl` doesn't, so Friday reads that. A line has `type` (`USER_INPUT`, with the words inside `<USER_REQUEST>`, or `PLANNER_RESPONSE`), `content` and `status`. A chat that starts with a `SYSTEM_MESSAGE` from another belongs to a subagent and is skipped. The folder isn't in it, except in a command's `Cwd`; Friday keeps the one its hook saw.
- **Commands it runs** see `ANTIGRAVITY_AGENT=1` and `ANTIGRAVITY_CONVERSATION_ID` (run).
- **Background work:** `agy -p` exists but isn't used, because nothing in its chats would say which are Friday's.

In August people reported that the app (2.5.0) and the editor (2.1.1) ran no hooks, only `agy` did (discuss.ai.google.dev, topics 176814 and 178288). On its first start `agy` offers to bring over Gemini CLI's settings, which can copy Friday's hooks for that one; the next sync takes them out.

**Open,** and only `agy` signed in can show it: that skills, subagents, MCP and hooks are found where the documentation says, that the first message gets the project's notes, and that a `pre-tool` hook with exit 2 stops a command.

## opencode

Run: 1.19.6 on December 23. **Open:** a signed-in chat, Mac and Windows.

- **Instructions:** `~/.config/opencode/AGENTS.md` (`XDG_CONFIG_HOME`). **Skills:** `~/.agents/skills` (`opencode debug skill` lists them).
- **MCP:** `opencode mcp add` writes one and no command removes it, so Friday doesn't use it.
- **Hooks** are JavaScript plugins, so there are none of Friday's.
- **Chats** are in a SQLite file that Friday doesn't read. Without a terminal it waits for its input to close.

## Across harnesses

**Where an app has the command inside** (`headless.cli.inside`). From documentation and issues, December 23. None was run.

| | Place | Source |
|---|---|---|
| Devin Desktop | Mac: `/Applications/Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin`. Windows and Linux: the same below `resources/app` of the install folder | docs.devin.ai, air-gapped install |
| ChatGPT app (Codex) | Mac: `ChatGPT.app/Contents/Resources/codex-cli/bin/codex`, before 26.924 `…/Resources/codex`. Windows: not documented | codex-host issue 395 |
| Claude Code | the VS Code extension: `~/.vscode/extensions/anthropic.claude-code-<version>/resources/native-binary/claude`. The docs name the copy, not the folder. The desktop app's isn't documented | code.claude.com/docs/en/vs-code |
| Copilot | none. VS Code's `copilot` only installs the real one when it's first used | its own file |

**Apps that start chats on a schedule** (`schedule`). All need the app open, and the user or their company can turn all of them off. From documentation, December 23.

| | How a task is made | Limits | Source |
|---|---|---|---|
| Claude Desktop | asked for in a local session in the Code tab | one missed run is made up; "always allow" is kept per task | code.claude.com/docs/en/desktop-scheduled-tasks |
| ChatGPT app | asked for in a chat | a run follows the chat's sandbox and approvals | learn.chatgpt.com/docs/automations |
| VS Code | asked for in agent mode (`configureAutomation`), with `chat.automations.enabled` | | code.visualstudio.com/docs/agents/run/automations |
| Devin | none on the computer. Its schedules run in Devin's cloud, where `~/.friday` isn't | | docs.devin.ai |

**Handing jobs to a chat.** Run on December 23 with the real commands against a stand-in model (Claude Code 2.1.357, Codex 0.180.0, Copilot 1.0.129), by command and by MCP, in a chat and as a scheduled run. All three did two jobs to the end each way, except as below. Afterwards the catch-up was gone from what Friday reads of the chat, and the messages around it were there.

- Output passed on whole: at least 20 KB. Copilot cuts first.
- Claude Code asks about a command with `{"` in it, in a heredoc too, whatever is allowed. Unattended, `Bash(<friday> job:*)` with `--permission-mode acceptEdits` gets through, or the two MCP tools when allowed.
- Codex in `exec` cancels `finish_job` (`destructiveHint`). It runs `friday job done` in `workspace-write`, with the writable folder Friday adds.
- What each keeps of a command's output: Claude Code a `tool_result` in a user line; Codex `custom_tool_call_output` and `function_call_output`; Copilot `tool.execution_complete.data.result.content`; Antigravity and Devin a line of their own; VS Code only the command.

**MCP without anyone there.** Claude Code and Copilot refuse Friday's tools until they're allowed (`--allowedTools mcp__friday`, `--allow-tool friday`), whatever the hints say. Run: 2.1.357, 1.0.129. **Open:** Devin and VS Code, and whether each harness starts MCP servers outside its sandbox.

**Read twice.** Devin reads `~/.claude/CLAUDE.md`, so Friday uses `~/.claude/rules/`. Devin also takes in `~/.copilot/skills` and `~/.codex/skills`, so Friday never writes there. VS Code can load `~/.claude/rules`: if Copilot shows Friday twice, keep only one of the two on that computer.

**Is it on this computer?** A folder alone doesn't say so. On a Mac without Claude Code and Codex, `~/.claude` and `~/.codex` existed, because VS Code and Devin use them. Friday looks for `~/.claude/projects`, `~/.codex/sessions` or the command.

**Which harness called `friday`?** `src/harnesses/source.ts` looks at `--from` or `FRIDAY_SOURCE`, then the nearest known parent process (not on Windows, where asking takes a second), then these variables:

| | Process | Variables | Model |
|---|---|---|---|
| Devin | `devin`, `Devin.app`, `Windsurf` | `WINDSURF_CASCADE_TERMINAL`, `DEVIN_PROJECT_DIR` | `DEVIN_MODEL` |
| Codex | `codex`, `@openai/codex` | `CODEX_THREAD_ID`, `CODEX_SANDBOX*`, `CODEX_MANAGED_BY_NPM` | `CODEX_MODEL` |
| Copilot | `copilot`, `@github/copilot`, `GitHub Copilot.app` | `COPILOT_AGENT_SESSION_ID`, `COPILOT_CLI`, `COPILOT_CLI_VERSION` (older) | `COPILOT_MODEL` |
| Claude Code | `claude`, `@anthropic-ai/claude-code` | `CLAUDECODE`, `AI_AGENT=claude-code…` | `ANTHROPIC_MODEL` |
| VS Code, agent unknown | `Code`, `Code Helper` | `TERM_PROGRAM=vscode` | |

Run: a Codex sandbox started from Claude Code inherits its variables and is still recorded as Codex.

**Commands in chats,** which `src/memory/repeats.ts` counts. Claude Code: `tool_use` with `input.command`, and `is_error` on the result. Codex: `function_call` named `shell` or `exec_command`, whose `arguments` hold `command` or `cmd`, with an exit code in the output; also `local_shell_call`. Copilot: anything shaped like a shell call. Devin's aren't read yet. Built from made-up examples; real chats are **open**.

**Browser use.** `@playwright/mcp` from Microsoft, 0.0.87 on December 15, started with `npx -y @playwright/mcp@latest`. **Open:** starting it inside each harness. Apps with windows need `npx` on the PATH they start with.

**Without the person's own instructions.** For `scripts/try-wording.mjs`, run on December 23 by reading what each request held:

| | Keeps them out | Doesn't |
|---|---|---|
| Claude Code 2.1.357 | `--setting-sources project --strict-mcp-config`, in a folder outside the home. The sign-in still works | the same inside the home: it walks up and finds `~/.claude` |
| Codex 0.180.0 | another `CODEX_HOME`, which needs a sign-in of its own | `--ignore-user-config`, `-c project_doc_max_bytes=0` |
| Copilot 1.0.129 | another `COPILOT_HOME`, or `--no-custom-instructions`, which drops the project's too | |
| Devin | not run. Another `XDG_CONFIG_HOME` should, since the sign-in is in `XDG_DATA_HOME`; the script checks first | |
