# Roadmap

One checklist, in the order to build. Each item says why it matters and when it's done. Tick it, add the decision to `docs/decisions.md` and the verified facts to `docs/harnesses.md`. IDs are stable, so commits and issues can reference them (`R3`).

**Order now:** R18 and R12 (make Friday visible and prove agents use it), R9 (reflect), R11 (background job), R8 (import), then the rest. A strict review scored Friday 4/10 as "one personal AI": it stores well but doesn't yet distill, act on its own, or show that it's working.

**The principle behind the order:** capture should be exact and passive, retrieval should be cheap and scoped, and the agent should do as little bookkeeping as possible. Anything Friday can do deterministically from files on disk, it does itself, not through a model.

## Now: make capture exact

- [ ] **R1. `save-conversation` copies the session itself wherever a transcript exists.**
  Today the agent retypes the conversation, which costs output tokens and drifts, truncates or summarizes on long sessions no matter how the skill is worded. Claude Code, Codex and Copilot already have the exact text on disk.
  - `friday save-conversation --session` finds the calling session's transcript and writes its user/assistant turns verbatim, reusing `src/transcripts.ts`.
    - Codex: `CODEX_THREAD_ID` → the rollout file with that id.
    - Claude Code: newest `.jsonl` under `projects/<cwd-slug>/` (or the session id from hook input, R4).
    - Copilot: newest `session-state/*/events.jsonl` whose `workspace.yaml` matches the cwd.
  - The `friday-save-conversation` skill runs this first and only writes the conversation by hand when Friday says it can't read the transcript. The skill stays a skill: the "word for word, never summarize" instructions are only needed on that fallback, and a skill is where long instructions belong. The MCP tool stays as transport.
  - Saving still matters for tools that keep transcripts: Claude Code deletes them after 30 days by default (`cleanupPeriodDays`), they're raw, and saving promotes a session into memory every tool can recall.
  - Done when: the skill produces a byte-exact copy in Claude Code, Codex and Copilot with no model-written text, and falls back cleanly in Devin Desktop.
  - Status: done for Claude Code (`CLAUDE_CODE_SESSION_ID`), Codex (`CODEX_THREAD_ID`, continuation files included) and Copilot CLI (`COPILOT_AGENT_SESSION_ID`). Claude and Codex verified by running the command inside a real session; Copilot by its real env value and transcript (in `copilot -p` the `friday` command itself was refused for approval even when allowlisted, so the end-to-end run needs an interactive session; R7 should find out why). Devin CLI waits on R2.

- [ ] **R2. Read Devin CLI sessions locally.**
  Devin CLI 3000.16 keeps sessions in plain SQLite: `~/.local/share/devin/cli/sessions.db` with tables `sessions` (id, working_directory, model, title, main_chain_id, …), `message_nodes` (session_id, node_id, parent_node_id, `chat_message` TEXT) and `prompt_history` (content, session_id).
  - Node 22's built-in `node:sqlite` reads it, so this needs no dependency.
  - Verify on a logged-in machine that `chat_message` is readable JSON, not encrypted. Then follow `main_chain_id` → parent links for the active branch, extract user/assistant text, and plug it into `recall`'s fallback and `save-conversation --session`. It also gives the model per session.
  - Devin Desktop (Windsurf-based) history appears to be encrypted. Agent-written verbatim stays the fallback there, and for cloud sessions.
  - Also look at `devin acp`: an Agent Client Protocol server whose `session/load` replays history. Out of the box it answered `initialize` with an internal error when not logged in; retry logged in.
  - Done when: `recall` finds text from Devin CLI sessions and `save-conversation --session` works in Devin CLI.
  - Status: `recall` reads Devin CLI sessions (verified against the real store with devin 3000.16.16). `save-conversation --session` waits on the variable that carries Devin's session id into commands it runs: `devin -p` refuses shell commands unless run with `--permission-mode dangerous`, so check it in an interactive session.

- [ ] **R3. Verify in real logged-in sessions.** The list is in `PENDING.md` (local) and `docs/harnesses.md` "Not verified yet":
  - MCP servers run outside the sandbox.
  - Agents call recall and remember unprompted.
  - Copilot's transcript shape.
  - The Copilot app reads `~/.copilot/instructions`.
  - Codex's Windows sandbox path format.
  - Devin's `--sandbox` write scope.

- [ ] **R18. One-line receipts when Friday does something.** Instruction-only, no hooks: when the agent saved, taught or forgot something, or a recalled note actually shaped the answer, it ends its reply with a single line, e.g. `Friday: remembered "ledger pool is 50"` or `Friday: used 2 notes from Devin (ledger, 3 Dec)`.
  - This shows the user Friday is working, without a paragraph that clutters the chat or the context.
  - Only on real events. Never "Friday is active" on every turn: that's noise, and it trains the user to ignore the line.
  - The CLI and MCP output end with the exact receipt text (`Receipt: Friday: remembered "…"`), so the agent copies it rather than composing one. That keeps it short and consistent across tools.
  - `receipts: true|false` in `friday.json`, on by default. Renders as one line in the "Using memory" section.
  - Watch Codex: its guide warns against prompting for status updates or preambles (it can end runs early). A receipt only at the end of a reply is different, but confirm with R12.
  - Done when: each tool prints exactly one receipt line after a remember or teach, and none on turns where Friday did nothing.

## Next: make capture passive (hooks)

- [x] **R4. Session-end capture hook.** Claude Code, Copilot, Codex and Devin all have `Stop`/`SessionEnd` hooks, and Claude-style hook input carries `transcript_path` and `session_id`. The hook runs `friday capture`, which journals a one-line pointer to the session (tool, project, title, path) and saves the session if the user opted in (`capture: "pointer" | "full"` in `friday.json`). No model involved. Codex needs a one-time `/hooks` trust; tell the user.
  - Status: shipped as `friday hook end` (no separate `capture` command), installed into all four tools. Verified live in Claude Code 2.1.339 and Codex 0.174. Copilot and Devin wait on R3: they need a login.
- [x] **R5. Pre-compaction capture.** `PreCompact` (Claude, Copilot, Codex) and `PostCompaction` (Devin) fire right before context is lost. Save the verbatim conversation then, so the "earlier messages not available verbatim" gap never happens in tools with hooks.
  - Status: `friday hook compact` in Claude Code, Codex and Copilot, with `capture: "full"`. Devin only has `PostCompaction`, after the context is gone; its SQLite store keeps the full session anyway, so its end hook covers it.
- [ ] **R6. Session-start context, scoped to the project.** Instructions are global, so they can't know the repo. A `SessionStart` hook can: inject `inbox/agent.md` handoffs and the notes tagged with the current project (`[tool · <project>]`) via `additionalContext`. Then the global block can shrink to identity, soul and rules, saving tokens in every session.
  - Status: project notes ship (`friday hook start`, Claude Code, Codex, Devin; Copilot can't add context at session start). Left: `inbox/agent.md` handoffs (with R11), and shrinking the global block once R12 can measure that nothing is lost.
- [ ] **R7. Permission allowlisting.** Pre-approve `friday` (the command and the MCP tools) in each tool's own permission settings so memory calls never prompt: Claude `permissions.allow` (`Bash(friday:*)`, `mcp__friday__*`), Devin `permissions.allow` (`Exec(friday)`), Copilot and Codex equivalents. A managed entry each, removed on uninstall, listed by `friday files`, covered by backups. This doesn't lift sandboxes (R3 decides whether the Codex writable root stays).

## Then: make memory better over time

- [x] **R8. Import what each tool already learned.** Claude Code auto memory (`~/.claude/projects/*/memory/*.md`), Copilot memory, Codex memories, Devin knowledge (where readable), plus `--from openclaw|hermes`. Imports go to a review file and the user picks what to keep. This is the fastest way to make Friday useful on day one.
  - Status: `friday import` and the question at install copy instructions and local memory into `imports/<tool>/`; the job reads 90 days of sessions by default, or any number, or all. Copilot Memory and Devin Knowledge are cloud-only. `--from openclaw|hermes` is left.
- [ ] **R9. `friday reflect`.**
  - Status: per-session distillation ships in the job (journal notes, open work, USER/RULES proposals, `friday review`). Left: proposals for MEMORY and topics, contradiction checks, and flagging notes never recalled. It turns the journal, saved conversations and captures into proposed edits to USER, RULES, MEMORY and topics, using the user's chosen tool headless (`codex exec --ephemeral`, `claude -p --no-session-persistence`, `copilot -p`, `devin -p`). It shows a diff and applies nothing without approval; it is the single writer for curated files. It also flags rules that contradict each other and notes older than N days that were never recalled (candidates to forget).
- [ ] **R10. Better recall.**
  - Status: BM25 ranking with stemming, synonyms, prefix matches and recency is done, for memory and transcripts. The `~/.friday/sessions/` archive is searched with the same ranking. Left: `--project` and `--tool` filters, an output cap.
  - Weight recent entries, give a bonus for exact phrases, filter by `--project` and `--tool`.
  - ~~Cache extracted transcript turns by file mtime~~: done as the `~/.friday/sessions/` archive (`friday archive`), refreshed incrementally before each `recall`.
  - Cap output characters for agents.
  - ~~Maybe a tiny BM25, still zero dependencies~~: done.
- [ ] **R11. Background daemon**
  - Status: the scheduled job ships (launchd, systemd/cron, Task Scheduler) and distills finished sessions: a model-free survey, live sessions first, the backlog by project activity and recency, batches per project, per-run and daily call caps, runners (tool and model) tried in order, backfill of any number of days or all. Left: a consolidation pass that turns a project's notes into a short brief, the daily digest in `inbox/user.md`, HEARTBEAT.md, and verifying the schedulers on real macOS and Windows machines. (the 24/7 part). Watch transcripts (read `~/.friday/sessions/`, which is already plain conversation); treat a session as finished on a native signal or an idle timeout; run `reflect` on finished sessions; write `inbox/agent.md` (handoffs) and `inbox/user.md` (daily digest, HEARTBEAT checklist). It excludes its own runs (`FRIDAY_INTERNAL=1`, `--ephemeral`) and strips Friday's injected block before distilling. macOS launchd first, Windows Task Scheduler next. Much of this shrinks once R4 to R6 exist: the daemon only adds distillation and digests.

## Later: polish and reach

- [ ] **R12. `friday test`.** A headless smoke test per tool: does it know its name, a rule, a recent note, and does it call `recall`? This is the regression check for wording changes in `docs/prompting.md`.
- [ ] **R19. Pick how memory reaches each tool by what it reliably reads.** Memory files stay in `~/.friday` (one source of truth). How they reach a tool is a per-adapter choice:
  - **inline** (today: Devin, Copilot, Codex): rendered into the tool's own file, so the tool can't skip it.
  - **import** (today: Claude Code `@~/.friday/SOUL.md`): live, no re-render needed.
  - **folder** (new option): one Friday-owned file per memory file in a folder the tool auto-loads, e.g. `~/.copilot/instructions/friday-soul.instructions.md`, `~/.claude/rules/friday-soul.md`, Devin `~/.devin/rules/`. This helps when a tool truncates or deprioritizes one long file. Copilot can also give each file its own `applyTo`.
  - **Never** copy files somewhere and just reference them ("read ~/.friday/SOUL.md"): agents skip that, and copies drift.
  - Make it a field on `AdapterSpec` (`instructions.delivery`), measured with R12 rather than guessed. Known pressure points: Codex stops at 32 KiB combined; Devin's base prompt is short, so inline content dominates; Copilot may drop long instruction files.
  - Done when: each built-in adapter's delivery is chosen from R12 results and recorded in `docs/harnesses.md`.
- [ ] **R13. MCP without the tool's CLI.** VS Code Copilot without `copilot`, Devin Desktop without `devin`: write the documented JSON config directly (as adapter data), so MCP works there too.
- [ ] **R14. Upgrades.** Stamp the Friday version in rendered blocks. `doctor` flags renders from an older version. `friday upgrade` = backup, update, sync.
- [ ] **R15. Several machines.** Optional: push `~/.friday` (already a git repo) to a private remote of the user's choosing. Off by default, since personal memory leaving a work laptop is a policy question for the user.
- [ ] **R16. Windows process-tree detection.** Source detection on Windows uses env markers only. Add a cheap ancestor lookup (one PowerShell CIM query, cached per process) if env markers prove too coarse.
- [x] **R17. Protect `~/.friday`.** Create it with owner-only permissions (0700 on macOS/Linux). Saved conversations are verbatim. Since 2026-12-14 they are in git, so secrets are scrubbed before writing (`src/scrub.ts`).
