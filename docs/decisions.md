# Decisions

Why Friday is shaped the way it is. Newest first within each section. Add an entry when you make a call someone might otherwise undo.

## Product

- **Wedge: personal AI on tools the company already approved.** OpenClaw, Hermes and similar can't be installed at most companies. Devin, Copilot, Codex and Claude Code can. Friday adds no runtime, API keys or vendor: markdown plus a small CLI.
- **Tool priority: Devin, then Copilot (VS Code, CLI, app), then Codex, then Claude Code.** Install order and wording effort follow it.
- **One adapter for all of Copilot.** VS Code agent mode, Copilot CLI and the GitHub Copilot desktop app share the Copilot runtime, the subscription, `~/.copilot` and skills. The app also has its own "App instructions" field, which Friday can't write.
- **Mac and Windows are first-class.** Paths are per-OS where tools differ; CI runs on all three OSes.
- **Don't duplicate what tools already do.** No secret scanner, no safety or permission rules, no generic coding advice. Every tool already has these, and repeating them costs tokens and causes conflicts. Friday adds identity, memory and continuity only.

## Memory model

- **Files follow the OpenClaw/Hermes convention**: SOUL, IDENTITY, USER, MEMORY, HEARTBEAT, a daily journal. This makes `import --from openclaw|hermes` trivial and familiar. OpenClaw's `AGENTS.md` is `RULES.md` here, because `AGENTS.md` means project instructions to every coding tool.
- **Small always-loaded files, enforced with caps** (Hermes-style). Curation keeps memory useful; bloat kills it. `teach` refuses to exceed a cap without `--force`; `doctor` reports usage.
- **Journal is append-only; curated files have one writer.** Agents and the CLI append to `journal/` (and later `inbox/`); only `teach`, `forget` and (later) `reflect` edit curated files. Concurrent writers would corrupt them.
- **Terminal commands are the universal write path.** MCP can be disabled by org policy (Copilot and VS Code have switches for that). Every agent can run a shell command. MCP is an add-on, not the foundation.
- **Passive capture beats asking agents to remember.** The daemon (later) mines local transcripts; `remember` and the skills are the high-signal fast path.
- **Agents never name themselves; Friday detects the source.** Making every call carry `--from devin` is something agents and users forget, and a wrong label is worse than none. Friday walks its process tree for the nearest known tool, falls back to env markers, and records `[tool/model · project]` on each note. Process tree beats env vars because env vars are inherited: Codex launched from a Claude Code terminal still carries `AI_AGENT=claude-code`. `--from` / `FRIDAY_SOURCE` stay as overrides.
- **Transcripts are a fallback, not a source of truth.** `recall` searches `~/.friday` first and only reads the tools' local transcripts when memory has no full match (or with `--deep`). Results name the tool and the exact file and line. Extraction is shape-based (find a role and its text, skip tool traffic and injected context) because every tool's format is internal and changes.
- **Verbatim capture by the agent, for tools Friday can't read.** Devin's history is encrypted in its cloud. The `friday-save-conversation` skill has the agent write the user/assistant turns word for word (no tool calls, no reasoning, a marker where its context was compacted) into `conversations/`. Agents are good at this and it beats downloading transcripts by hand.
- **Everything Friday puts on the machine is identifiable by name.** Skills are `friday-*` (taught skills get the prefix automatically), files are `friday*`, shared files use `friday:start`/`friday:end` markers (`# friday:start` in TOML). `friday files` lists them by marker, so leftovers show up even after config drift.
- **Recent journal entries are inlined** (last 3 days, about 1,500 chars), so a note saved in Devin shows up in Codex's next session without a `recall`. `teach` entries are excluded because they're already in USER/RULES.
- **Every change re-renders every installed tool**, and `~/.friday` is a git repo with auto-commit, `history` and `undo`.
- **No redaction before distillation.** The model that produced a transcript already saw it, and the same tool distills it.

## Rendering and installation

- **Inline content, except where the tool can import.** Agents skip "go read this file" instructions. Only Claude Code resolves `@imports`, so it imports `~/.friday/*.md` live; the others get content rendered in and re-rendered on every change.
- **Persona wording is layered, never "You are X".** Each tool's system prompt already asserts an identity (Devin's literally starts "You are Devin…"). See `docs/prompting.md`.
- **Global and user-level locations only.** Never repo files: personal memory would be committed.
- **Own file where the tool reads a folder** (Copilot `instructions/`, Claude `rules/`); a **managed block** where it reads one file (Devin and Codex `AGENTS.md`). Blocks are prepended (identity first), replaced in place, removed cleanly, and the file is backed up the first time.
- **Codex `AGENTS.override.md`:** Codex reads only the override when it exists and isn't empty, so Friday writes there in that case.
- **Shared skills folder.** Devin, Copilot and Codex all read `~/.agents/skills`; installing per tool would show duplicates (Devin also imports `~/.copilot/skills` and `~/.codex/skills`). Claude Code uses `~/.claude/skills`.
- **Claude Code goes into `~/.claude/rules/`, not `CLAUDE.md`.** Devin reads `~/.claude/CLAUDE.md` as a global rule and would load Friday twice; it doesn't read `rules/` (verified with `devin rules list`).
- **Adapters are pure data**, built-in or `~/.friday/adapters/*.json`. A tool moving its config is a JSON edit, not a release.
- **The template is built in; `template --eject` makes it the user's.** Copying it at `init` would freeze users on old wording forever.
- **`install` asks** which tools to combine (found ones pre-selected). `--yes` takes every found tool; naming tools skips the picker.
- **Zero runtime dependencies**, so it's easy to approve at work.
- **MCP is registered through each tool's own CLI, never by editing its config.** The CLIs know their current format and location; Friday records the registered command in `friday.json` so `sync` only calls a CLI when the command changed (Friday or Node moved). The command is absolute (`<node> <cli.js> mcp`) because GUI apps often start without the user's shell PATH. MCP is registered before instructions are rendered, and instructions mention the MCP tools only for tools where registration succeeded. A missing CLI is not an error: Friday prints the command to run. `~/.claude.json` isn't backed up (it holds live Claude Code state a restore would clobber); `claude mcp remove` is its undo.
- **MCP tool calls run the CLI commands in-process** (`run([...])` with captured output), so the two paths can never drift. Text goes after `--` so a note starting with `--force` stays text, and `"-"` is refused (the CLI would read stdin, which is the protocol stream).
- **Backups are sets, taken per operation, kept only when something changed.** `install`, `uninstall`, `sync` and `backup restore` snapshot every path they may write (instruction files, config, Friday's skill folders) into `~/.friday/backups/<time>-<seq>-<reason>/` with a manifest, including paths that didn't exist yet, so restore can remove them. Sets where nothing changed are dropped, so the last 5 (`backups.keep`) stay meaningful. Memory edits (`remember`, `teach`) only re-render Friday's own blocks and aren't backed up; `~/.friday` has git for that. This replaced the old per-file "first touch" copies.
- **Which write path escapes a sandbox.** A command the agent runs (`friday remember`) is a child of the sandboxed shell, so it inherits the sandbox no matter where `friday` is installed (verified: EROFS inside `codex sandbox`). MCP servers and hooks are started by the tool itself, outside the agent's command sandbox, so they're the clean write path where available (verify per tool when building them). MCP and hooks can be switched off by org policy, so the CLI stays the universal path, and the writable root below keeps it working. Allowlisting `friday` in each tool's permissions (roadmap) removes approval prompts; it doesn't lift a sandbox.
- **Make the sandbox allow Friday, don't ask agents to escalate.** Codex's default workspace-write sandbox makes `~/.friday` read-only, so `remember` would fail or prompt every time. Install adds exactly one writable root (`~/.friday`) in a marked block. Permission-profile setups are someone's deliberate security config, so Friday prints the line instead of editing it. Re-rendering other tools from inside a sandbox is allowed to fail: the note is saved, and the next sync catches up.
- **Transcript recall reads only the user's own conversations.** Threads a tool ran by itself are skipped whole: Codex guardian (auto-approval) reviews and spawned agents (`session_meta.payload.source.subagent`), and Claude subagents (`<session>/subagents/`, adapter `transcripts.exclude`). On a real machine they were 295 of 331 Codex rollouts and 739 of 1206 Claude files, and since the newest-300 cap applied first they pushed real sessions out of recall. The skip runs before the cap. Headless Claude runs (`entrypoint:"sdk-cli"`, plugins and scripts calling `claude -p`) are skipped by the same reasoning: nobody typed them, and Friday's own future headless runs must not feed back into recall.

## Roadmap

Moved to [roadmap.md](roadmap.md), one checklist with stable IDs (R1, R2, …).
