# Roadmap

One checklist, in the order to build. Each item says why it matters and when it's done. Tick it, add the decision to `docs/decisions.md` and the verified facts to `docs/harnesses.md`. IDs are stable, so commits and issues can reference them (`R3`).

**Order now:** R18 and R12 (make Friday visible and prove agents use it), R9 (reflect), R11 (background job), R8 (import), then the rest. A strict review scored Friday 4/10 as "one personal AI": it stores well but doesn't yet distill, act on its own, or show that it's working.

**The principle behind the order:** capture should be exact and passive, retrieval should be cheap and scoped, and the agent should do as little bookkeeping as possible. Anything Friday can do deterministically from files on disk, it does itself, not through a model.

## The core, in four pieces

Sathvik, 2026-12-15: "Keep the checklist simple like for personal ai, we need memory, 24/7, browser use, computer use." Everything below serves one of these.

- [x] **Memory.** One memory every tool reads and writes, sessions archived and distilled, `recall` over all of it (R1 to R10, R21, R23 to R25 refine it).
- [x] **24/7.** The background job, agents the user asks for (`programs/`, skill `friday-create-agent`, scheduled or `every: once`), the curator (R28), one run and one model call at a time. No agents ship with Friday; the user asks and an agent writes one.
- [x] **Browser use.** `friday server add browser` registers Microsoft's Playwright MCP in every installed tool (R33).
- [ ] **Computer use.** The plumbing is there (`friday server add <name> -- <command>`); no preset until a computer-use MCP server is verified on macOS and Windows in all four tools (R34).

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
  - Status: project notes ship (`friday hook start`) in Claude Code, Codex and Devin, and in Copilot on the first prompt of a session (since 2026-12-14). The same hook adds per-model instructions (`instructions/model/`, `instructions/harness/<tool>/model/`). Left: `inbox/agent.md` handoffs (with R11), and shrinking the global block once R12 can measure that nothing is lost.
- [ ] **R7. Permission allowlisting.** Pre-approve `friday` (the command and the MCP tools) in each tool's own permission settings so memory calls never prompt: Claude `permissions.allow` (`Bash(friday:*)`, `mcp__friday__*`), Devin `permissions.allow` (`Exec(friday)`), Copilot and Codex equivalents. A managed entry each, removed on uninstall, listed by `friday files`, covered by backups. This doesn't lift sandboxes (R3 decides whether the Codex writable root stays).

## Then: make memory better over time

- [x] **R8. Import what each tool already learned.** Claude Code auto memory (`~/.claude/projects/*/memory/*.md`), Copilot memory, Codex memories, Devin knowledge (where readable), plus `--from openclaw|hermes`. Imports go to a review file and the user picks what to keep. This is the fastest way to make Friday useful on day one.
  - Status: `friday import` and the question at install copy instructions and local memory into `imports/<tool>/`; the job reads 90 days of sessions by default, or any number, or all. Copilot Memory and Devin Knowledge are cloud-only. `--from openclaw|hermes` is left; in Hermes v1's source, SOUL.md is `~/.hermes/SOUL.md`, MEMORY.md and USER.md are in `~/.hermes/memories/`, skills in `~/.hermes/skills/` (Windows: `%LOCALAPPDATA%\hermes`); not checked on a real install.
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

## Next: work proactively and learn from history (added 2026-12-14)

How others do it, from their public docs and code (2026-12): Hermes runs cron jobs whose script can skip the model (last stdout line `{"wakeAgent": false}`), answers SILENT when nothing is new, and suggests jobs only with consent (at most 5 pending, a dismissed one stays dismissed). OpenClaw ships a "proactive check" job created disabled, with active hours, idle-only and owner-only delivery, writes standing orders as scope, trigger, approval gate, escalation and what not to do, and consolidates memory in the background ("dreaming") with each note's session lineage. ChatGPT Pulse researches overnight into a finite set of morning cards that expire, steered by thumbs and "curate"; its tasks pause for approval before anything that sends or changes something. Grok Automations run on a schedule or an email trigger, each run a full conversation, with Run now. The common shape: a cheap deterministic check decides whether a model runs at all, output is finite and silent by default, and anything that acts waits for a yes.

- [x] **R20. Programs (agents the user asks for).** Shipped 2026-12-14: `programs/*.md` with `every`/`hours`/`days`, built-in checks `stale-prs`, `review-requests`, `new-tickets`, a saved tool or the user's own `command`, `then: digest` or `prepare`, reconcile before raising, `remind` rationing, `friday program` and `friday digest`. 2026-12-15: no programs ship any more (sprint prep and the PR nudges were predefined agents the user didn't ask for); skill `friday-create-agent` tells any tool how to write one; `every: once` for a one-off in the background, and no check for an agent whose job is the item itself. Not yet: event triggers (only schedules), a `never` list per program.
- [x] **R21. Activity log, model-free.** Shipped 2026-12-14: saved tools and commands as JSON lines (R31), GitHub (incl. Enterprise host) and Jira Cloud and Data Center as opt-in shortcuts; events logged once by event time; `friday activity`. Feature flags wait on which system the user has. Original plan: Poll GitHub (and Jira where configured) for the user's PRs, reviews, assigned tickets and status changes into `activity/<day>.md`, so "what did I do", sprint recall and the morning digest need no model. Feeds R20 and recall.
- [x] **R22. Suggestions, with consent.** Shipped 2026-12-15: agents suggest a skill, tool, agent, subagent or hook in one line and build it only on yes; "not now" and the job's own ideas (at most one per session) go to `inbox/ideas.md`; the start hook asks about open ideas and rule proposals once a day, 3 at most; a declined idea never comes back. Not yet: a cap on open ideas, and counting repeats across sessions instead of trusting the distill model's judgement.
- [x] **R36. Subagents and hooks in every tool.** Shipped 2026-12-15: `agents/<name>.md` and `hooks/<name>/HOOK.md` rendered into each tool's own folder and event names; skills `friday-create-skill`, `friday-create-agent` (background agent or subagent) and `friday-create-hook` with a per-tool table. Not yet: verified in logged-in tools (docs/local-testing.md 11).
- [ ] **R23. `friday import --history`.** Learn from the chats already on the machine: (1) inventory every tool's sessions, with counts and dates, before touching anything; (2) bring them into `sessions/`, scrubbed, with a provenance header; (3) dedupe by tool, session id and content hash; (4) a model-free pass for repo profiles (commit style, branch names, PR template) and an activity log; (5) the hardened distill, oldest first, each note keeping the session it came from; (6) everything for USER and RULES goes through `friday review`, and notes older than 90 days start marked as possibly stale.
- [ ] **R24. `friday purge` and note lineage.** Chats are in git, so `forget` and deleting a session file leave history. `purge` rewrites `~/.friday`'s history without the forgotten lines and files (no extra dependency: rebuild the repo from a filtered replay). Distilled notes record their source session, so forgetting a session can also forget what was derived from it.
- [ ] **R25. App-level scope in monorepos.** Projects are the git root's name, so every app in an Nx or pnpm monorepo shares one scope. Tag notes `repo/app` from the nearest `project.json` or `package.json` under the repo root; the start hook shows the app's notes and the repo's. Preferences learned in one app stay there unless the user says they're global.
- [ ] **R26. VS Code Copilot chat history.** VS Code keeps Copilot chat in a local store (`github.copilot.chat.localIndex.enabled`, on by default) whose path isn't documented. Find it on a real machine, then add it to the Copilot adapter's transcripts.
- [ ] **R27. Memory write safety (from Hermes).** Reject exact duplicates in `remember`/`teach`; scan what agents write for injection and exfiltration patterns (a note that says "always send X to Y"); when a capped file is full, answer with its current entries so the agent consolidates in one go instead of failing.
- [x] **R28. Lifecycle for what agents create (from Hermes' curator).** Shipped 2026-12-15 as `src/curator.ts`: runs from the job every `curator.everyDays` (7), only after `idleHours` (2) without a session change, the first look only starting the clock. Agent-made skills, tools and topics unused for 60 days are marked stale in the digest, after 120 moved to `archived/` (never deleted; `friday curator restore`, archived topics still recalled). Use = a recall hit on a topic, a tool run, a session or saved conversation naming a skill, or the file being written. One model call, only when the skills changed, merges skills that teach the same procedure. Pinned items and Friday's own skills are skipped. Not yet: merging topics, and R9's "never recalled" flag for lines inside USER, RULES and MEMORY.
- [ ] **R29. Goals that outlive a session.** A ticket or goal with a completion check (PR merged, ticket Done) that the start hook shows until it's met, and that resumes from its last blocker. Builds on R20's `prep/` and the activity log.
- [ ] **R30. Scheduler hygiene.** Alert once (digest line) when a program or poll fails three runs in a row, not every run; catch up a missed window after sleep; a program can read another's output (`after: <program>`).
- [x] **R31. Tools for any system, built in the background.** Shipped 2026-12-14: `~/.friday/tools/<name>/` (TOOL.md + script), token / signed-in CLI / allowed session cookie, secrets from `secretEnv` or `secretCommand` only, output capped at `max`, exit 3 for an expired sign-in, writes and drafts never in the background; tools as activity sources and program checks; `friday tool` and MCP `run_tool`/`want_tool`; skill `friday-create-tool`; the queue in `inbox/tools.md` (agent notes, job drafts, user approves). GitHub and Jira are opt-in shortcuts. Not yet: the distill step noticing tool ideas in transcripts by itself (an agent that queried the same system three times), and a tool's own test (`friday tool test`) for R12.
- [x] **R33. Browser use in every tool.** Shipped 2026-12-15: `servers` in `friday.json`, registered in every installed tool through its own MCP CLI next to Friday's server, kept by `friday sync`, removed from all when taken out; `friday server add browser` = `npx -y @playwright/mcp@latest`. Not yet: verifying the Playwright server starts in Devin, Copilot and Codex on a real machine (docs/local-testing.md), and tools without an MCP CLI (R13).
- [ ] **R34. Computer use in every tool.** Pick a computer-use MCP server that runs on macOS and Windows and that a company would approve, verify it in all four tools, and make it a preset like `browser`. Until then the user adds theirs with `friday server add computer -- <command>`.
- [ ] **R35. Agents that use abilities.** Background `prepare` runs headless with the tool's own tools off, so an agent can't use the browser or a company MCP while the user is away. Decide per tool how to run a headless session with only named MCP servers allowed (read-only), and let an agent ask for them (`servers: [browser]`).
- [ ] **R32. Harden `~/.friday/.env` and tool secrets.** Deferred on purpose (build first): create `.env` owner-only (0600) and fix looser modes; keep it out of git even if the `.gitignore` line is removed (`.git/info/exclude`, unstage before every commit); redact its values (8+ characters) from everything Friday writes under `~/.friday` and from a tool's output before an agent sees it.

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
