# AGENTS.md: working on Friday

Friday turns the AI coding tools a company already approves (Devin, GitHub Copilot, Codex, Claude Code) into **one personal AI**: one soul, one memory, one set of skills, kept in `~/.friday` and rendered into each tool's global config. This file is the handoff for any agent or person picking up the work. Read it fully before changing anything.

## Read first
- `PENDING.md` if present: local-only handoff notes (gitignored, never pushed). What is left, in order, including what needs the user.
- `README.md`: what users see. `docs/how-it-works.md`: files, what each tool gets, what runs when.
- `docs/roadmap.md`: what to build next, in order.
- `docs/decisions.md`: every product and design decision so far and **why**. Don't relitigate these without new information.
- `docs/harnesses.md`: verified facts per tool (paths, hooks, MCP, transcripts, headless flags). Re-verify before relying on anything marked unverified.
- `docs/prompting.md`: how instructions are worded per tool, and why.

## Commands
```
npm install
npm test             # tsc build + node:test, one file per area, against throwaway homes
npm run build        # dist/src/cli.js is the bin
node scripts/bench-recall.mjs dev   # how well a note is found; `held` is for a final check, never tune on it
node dist/src/cli.js <cmd>   # run locally; use HOME=/some/tmp to avoid touching your real config
```
Node ≥ 22. CI runs on macOS, Windows and Linux (`.github/workflows/ci.yml`).

## Code map
| File | Owns |
|---|---|
| `src/cli.ts` | `run(argv, ctx)`, the testable entry point: finds the handler, upgrades an older home, shows the new-version notice. `main` turns errors into exit codes. |
| `src/commands/*.ts` | One handler per command: `harness`, `agent`, `things` (skill, project), `setup` (install, config, update, …), `memory`, `background` (status, and the older job, program, curator, …), `build` (tools, servers, …), `hook`. `shared.ts` has what they share, `takeAway` and `editFile` for `remove` and `update` included. Things people add take list, show, add, update, remove. |
| `src/help.ts`, `src/args.ts` | Every command, option and example, in one registry that all help reads; arguments are parsed by it. Add a command here and in `src/commands/`. Names from before 0.7.0 are in `UNLISTED`, with what they are called now. |
| `src/setup.ts` | The guided `friday install`: steps as data (what it does, how to change it later, the question, the answer in words), review, then `applySetup`. Also the runner picker `friday agent update learning` uses. |
| `src/prompts.ts` | `pickOne`, `pickMany`, `answer` (yes, no or later with typed words), `confirm`, `ask`: arrow keys at a terminal, a typed line anywhere else. |
| `src/ui.ts` | The one look: titles, columns, tables, marks, color, wrapping. Print Friday's words with `say`, content with `ctx.out`. |
| `src/clis.ts` | A tool's terminal command: finding it (also outside the PATH), how to install it, waiting for it, whether it is signed in (`HarnessSpec.headless.cli`). |
| `src/presence.ts` | Whether a harness is on this computer (Friday's own files don't count), and which picked ones have turned up. |
| `src/hello.ts` | The test of a harness and model: one hello, and why it failed in plain words. |
| `src/config.ts` | `friday.json`: defaults, `SETTINGS` (every setting, described once), checking, upgrading an older file. |
| `src/upgrade.ts` | What an older `~/.friday` needs on the first command of a new version; shipped skills the user didn't edit are refreshed. |
| `src/learned.ts` | The "Learned from your chats" part of USER, MEMORY and SOUL: the user's own lines always win. |
| `src/handout.ts` | Jobs handed to a chat (`friday job next`, `job done`, MCP `next_job`, `finish_job`): what waits, parts, the code at the end, checking and saving by kind. |
| `src/tickets.ts` | What is handed out, questions a round leaves for a chat, when an app's schedule last asked. Run state in `.cache/`. |
| `src/catchup.ts` | Keeping a catch-up out of what Friday learns and saves: the stamp, and cutting that part out of a chat. Every transcript reader goes through `withoutCatchUps`. |
| `src/app-schedule.ts` | The message to paste into an app that can start chats by itself, waiting for its first job, noticing that it stopped. |
| `src/runner.ts` | Who does a background call: `job.runners` in order or in turns, the daily budget, running a tool headless. |
| `src/self.ts`, `src/notice.ts` | The build in use, the launcher, the PATH line, `friday update`; the daily look for a new version. |
| `src/context.ts` | `Ctx`: home, env, platform, dry-run, output, clock, prompt. **All I/O goes through it**, so tests run against fake homes and fake platforms. `resolvePath` handles `~`, `${VAR:-default}` and per-OS `PathSpec`. |
| `src/harnesses/builtin.ts` | The built-in tools as pure data. Order = priority (Devin, Copilot, Codex, Claude, then the ones listed only where they are installed, `onlyIfHere`). |
| `src/harnesses/types.ts` | `HarnessSpec`, the contract for built-in and the user's own. |
| `src/harnesses/registry.ts` | Loads built-ins + `~/.friday/harnesses/*.json`, detection. |
| `src/harnesses/script.ts` | A user's own script for a harness whose chats or hooks Friday doesn't know (`script` in its file): what it is asked, what it prints, how long it gets. |
| `src/harnesses/check.ts` | Onboarding a tool: `friday harness new` (a skeleton, or a built-in's shape with paths moved), `friday harness check` (each part on this machine, paths another harness owns refused), the prompt and guide for one that isn't listed. Skill `friday-add-harness` drives it. |
| `src/instructions.ts` | Renders what a tool receives: template + memory files + overlay, inline or `@import`. |
| `src/templates.ts` | `BASE_TEMPLATE` (the core) and `DETAIL_TEMPLATE` (longer guidance, left out for tools in `lean.harnesses`), files created by `init`, built-in skills. |
| `src/install.ts` | Writes instructions (managed block or own file), backups, skills, uninstall, sync. |
| `src/block.ts` | `<!-- friday:start -->…<!-- friday:end -->` upsert and remove. |
| `src/memory.ts` | remember / recall / teach / forget / save-conversation, journal, caps, routing, `friday-` skill prefix. |
| `src/layout.ts` | Where things live in `~/.friday` (path helpers for `memory/…` and `inbox/prep`), and `migrateLayout`, which moves an older home on the next command without losing a line. |
| `src/scopes.ts` | Memory scopes beyond global: project preferences and summary (`teachProject`, `setSummary`), topics (`memory/topics/<name>.md`, front matter `description`/`when`/`projects`), matching a prompt to topics by whole words, the text a topic adds to a session. |
| `src/render.ts` | ~40-line template engine: `{{x}}`, `{{#if}}…{{else}}…{{/if}}`, `{{#unless}}`. |
| `src/corrections.ts` | `memory/corrections.md`: what the person corrected and in how many chats; the second proposes a rule, a rule repeated in 3 a hook; ideas also need two chats. |
| `src/pullback.ts` | Lines written into Friday's part of a harness file: found by hashes of what Friday wrote (`.cache/written/`), sent to `friday review` before sync replaces the part. |
| `src/search.ts` | BM25 ranking for `recall` and transcript search: stemming, synonyms, prefixes, recency weight. |
| `src/hooks.ts` | `friday hook`: session hooks per tool (`HarnessSpec.hooks`), project notes, preferences, summary and topic index at start, topics a prompt names (`prompt` event), capture at end and before compaction; the user's own hooks (`hooks/<name>/HOOK.md`, events mapped by `HarnessSpec.hooks.names`, run by `friday hook run`). |
| `src/import.ts` | `friday harness import`: copies each tool's own instructions and local memory into `memory/imports/<tool>/` (`HarnessSpec.import`). |
| `src/job.ts` | The background job: model-free survey and plan (live projects first, busiest next, each project oldest first, batched, call caps) → headless distillation by `job.runners` in order (`HarnessSpec.headless`) → journal, `inbox/`, `friday review`.; the distill step also keeps a summary per project, learns into topics and saves preferences scoped to a repo or topic (`applyDistilled`). |
| `src/review.ts` | `friday review`: everything that waits for the user as Yes, No or Later; typed words read once by the background harness (`understand`), kept beside the rule until one can. |
| `src/activity.ts` | The activity log: model-free polls of the user's own tools and commands (`activity.sources`) into `activity/<day>.md`, each event once, snapshot in `.cache/activity.json`. |
| `src/programs.ts` | Programs, the agents a user asks for (`programs/*.md`, none shipped; `every: once`, no check): schedule (`every`, `at`, `after` another), check, reconcile, ration, a line after 3 failures, digest (`inbox/digest.md`), `prepare` plans in `inbox/prep/`, and the digest lines the start hook shows. |
| `src/agent-draft.ts` | `friday agent add "<what>"`: the prompt, the checked answer, the program file. Never a command from a model. |
| `src/gone.ts` | What an older home still has on that Friday no longer does by itself, and what to do instead. |
| `src/tools.ts` | Saved tools (`tools/<name>/TOOL.md` + script): parse, run with the secret from `secretEnv`/`secretCommand` as `FRIDAY_SECRET`, cap output at `max`, exit 3 = expired sign-in, refuse secrets in files and background runs of writers and drafts; scaffold; the list agents see. |
| `src/toolqueue.ts` | Tool ideas in `inbox/tools.md`: `want` (agents, mid-task), drafting in the job with tools off, `approve`/`reject`. |
| `src/ideas.ts` | Ideas in `inbox/ideas.md` (skill, tool, agent, subagent, hook): `suggest` from agents and the distill step, `ideas done/reject`, and `waitingForUser`, the start-hook lines for proposals and ideas (each once a day). |
| `src/subagents.ts` | Subagents: `~/.friday/agents/<name>.md` rendered as `friday-<name>` into each tool's agents folder (`HarnessSpec.agents`, Markdown or Codex TOML), `<tool>.<field>` pass-through, `only`, never overwriting a file without the marker. |
| `src/curator.ts` | The curator: weekly when idle, stale and archived marks for agent-made skills, tools and topics (never deletes), one model call to merge overlapping skills, `friday agent show tidy`. |
| `src/usage.ts` | When each skill, tool and topic was last used (`.cache/usage.json`), for the curator. |
| `src/soul.ts` | What the AI is here for (`PURPOSE`) in a SOUL.md from before 0.9.0: added on `sync` when it is still a starter, asked about in `friday review` when the user changed it, once. |
| `src/facts.ts` | The project file (`memory/projects/<name>.md`: Summary, Preferences, Learned, Counted; lines the user adds are kept): learned ones pending until `facts.confirmAfter` sessions confirm them, on contradiction fixed in place, dropped when removing it affects little, or kept in doubt (`factReferences` checks what in ~/.friday relies on it); counted ones from shell calls in transcripts (`toolCalls`, `normalizeCommand`, `scanRepeats`, cached in `.cache/repeats.json`), repeated queries sent to the tool queue. |
| `src/frontmatter.ts` | Front matter and command parsing shared by programs and tools. |
| `src/models.ts` | Model catalog per tool (`HarnessSpec.models`): shipped, discovered from the tool's CLI, user overrides; runner checks for `friday agent update learning`. |
| `src/schedule.ts` | Schedules `friday job run` with launchd, systemd user timers or cron, Task Scheduler; whether that entry is active; starting a round from a chat (`roundFromChat`). `scripts/check-schedule.mjs` tries it with the real scheduler in CI. |
| `src/doctor.ts` | Health report: settings, caps, per-tool current / stale / missing, runners whose command is gone, token cost. |
| `src/status.ts` | `friday status` and MCP `status`: background work (job, programs, curator), what waits on the user, what they built, recent projects. Model-free. |
| `src/mcp.ts` | `friday mcp`: stdio MCP server; each tool call runs the matching CLI command in-process. |
| `src/mcp-register.ts` | Registers/removes Friday's server and every server in `servers` (browser preset) via each tool's CLI (`HarnessSpec.mcp`), records them in `friday.json`. |
| `src/backup.ts` | Backup sets around install/uninstall/sync/restore: snapshot, drop if unchanged, keep last N, restore. |
| `src/git.ts` | Auto-commit `~/.friday`, history, undo. |
| `src/codex-sandbox.ts` | Adds/removes `~/.friday` in Codex's `[sandbox_workspace_write].writable_roots`; snippet for permission profiles. |
| `src/transcripts.ts` | Shape-based extraction of user/assistant turns from local transcripts; the `recall` fallback. |
| `src/archive.ts` | `friday archive`: every tool's sessions as plain conversation in `~/.friday/memory/sessions/`, incremental via `.index.json`; `recall` searches it. |
| `src/scrub.ts` | Secret scrubbing for everything copied out of a conversation (archive, saved conversations), when the `scrub` setting is on (off by default). |
| `src/source.ts` | Which tool, model and project wrote a note (process tree, then env markers). Agents never pass `--from`. Which repo a directory is (`projectInfo`: the git remote, `upstream` before `origin`, read from git's files; else the main checkout's folder). |

## Rules for changes
- **Zero runtime dependencies.** Enterprise reviewers read `package.json`. Dev deps only (`typescript`, `@types/node`).
- **Never write project or repo files** (`.github/copilot-instructions.md`, a repo's `AGENTS.md`, `CLAUDE.md`). Friday is personal; only global and user-level locations.
- **Name everything Friday installs `friday*`** (skills `friday-*`, files `friday.*`, markers `friday:start`/`friday:end`) and make `friday files` find it.
- **Never clobber user content.** Shared files get a managed block (prepended, replaced in place, removed cleanly, backed up first). Prefer a file Friday owns when the tool reads a folder. Skills Friday didn't install are never overwritten (`.friday-managed` marker).
- **Harnesses are data.** A new tool, or a tool that moved its config, should need only an `HarnessSpec`, built-in or user JSON. If you need code for a tool, add a capability to the spec, not an `if (id === 'x')`.
- **Verify tool facts** against official docs or the shipped CLI and record them in `docs/harnesses.md` with the source. Several things in this space change monthly.
- **Wording follows `docs/prompting.md`**: no "You are X" (every tool's system prompt already says who it is), inline for tools that can't import, no instructions about plans, preambles or status updates.
- **Don't duplicate what tools already do** (security rules, permission prompts, secret scanning, generic coding advice). Friday adds identity, memory and continuity only.
- **Mac and Windows matter.** Every path goes through `resolvePath` with per-OS variants where tools differ (Devin uses `%APPDATA%` on Windows). Add a test with `platform: 'win32'` when you add a path.
- Every behaviour change gets a test in the file for its area: `test/install`, `memory`, `job`, `agents` or `setup` `.test.ts` (sandboxed `Ctx` from `test/helpers.ts`, `interactive: false`, fixed clock).
- **Nothing tied to one stack, company, system or role.** That is for the user to teach, or a tool or agent of theirs; examples in help, skills and prompts included. Harnesses are the exception, as files.
- **Anyone may use Friday, not only developers.** No role in templates or examples; messages say what happened and what to do next, in plain words.
- **Say "harness" for Copilot, Devin, Codex and the like, "tool" for a tool** (a script in `tools/`, an MCP tool), in everything a person or an agent reads.
- **Adding a setting:** `DEFAULT_CONFIG` and one line in `SETTINGS`. Never rename a key: an older version may read the same file.
- **Commits:** imperative subject, body explains why. Don't commit `dist/` or `node_modules/`.

## Testing against real tools
Real CLIs verified in this repo's history, all against a throwaway `HOME` and none needing a login: Copilot CLI 1.0.121 (`copilot instruction list`, `skill list`, `mcp get`), Devin 3000.16.16 (`devin rules list|show`, `skills list|paths`, `mcp list`), Codex 0.174 (`codex sandbox`, `mcp list`) and Claude Code 2.1.337 (`claude mcp list` health check). Repeat these when touching harnesses:
```
export HOME=$(mktemp -d)
node dist/src/cli.js init && node dist/src/cli.js install --yes
copilot instruction list; copilot skill list           # npm i @github/copilot
devin rules list; devin rules show AGENTS; devin skills list   # curl -fsSL https://cli.devin.ai/install.sh | bash
```

`scripts/try-wording.mjs` compares a signed-in harness without and with the lines about what the AI is here for, in a folder of its own. It calls models, so it asks first. `--search` compares searching with one wording and with three, over the made-up notes in `test/recall/`. To compare another wording, change what `makeFolder` takes out for `old`, and `CASES`.

## Verifying transcript parsing on a real machine
The cloud container that built `src/transcripts.ts` only had a Claude Code transcript. On a machine with real sessions, check each tool without touching your real `~/.friday`:
```
npm test && export FH=$(mktemp -d)
FRIDAY_HOME=$FH node dist/src/cli.js init
# pick a phrase you know you typed in that tool recently
FRIDAY_HOME=$FH node dist/src/cli.js recall "<phrase>" --deep
node -e 'import("./dist/src/transcripts.js").then(m=>{for(const t of m.readTurns(process.argv[1]))console.log(t.line,t.role,t.text.slice(0,100).replace(/\n/g," "))})' <transcript.jsonl>
```
Expect only things you typed and the agent's visible replies: no tool calls, tool output, environment blocks, AGENTS.md or Friday's own block. Paths: Claude `~/.claude/projects/*/*.jsonl`, Codex `~/.codex/sessions/**/rollout-*.jsonl`, Copilot `~/.copilot/session-state/*/events.jsonl` (Copilot's shape is the least verified). Fix `turnFromLine`, add the shape to the transcripts test, and record it in `docs/harnesses.md`. Never commit a real transcript (`*.jsonl` is gitignored); build fixtures by hand.

## Current state and next steps
Shipped: core, source auto-detection, install backups, the MCP server (registered in all four tools), the Codex sandbox writable root, the transcript fallback for `recall`, `save-conversation`, `friday files`, session hooks (project notes, capture), BM25 recall, import at install, the background job with `friday review`, the activity log and programs with the digest, saved tools and the tool queue (no tracker or code host assumed), memory by scope (global, project, topic) with the layout under `memory/`, and `friday status`. Which fact goes in which file is in `docs/memory-files.md`. **What's next is `docs/roadmap.md`**, in order, with stable IDs (R1…). Work it top to bottom; when you finish an item, tick it, add the decision to `docs/decisions.md` and verified facts to `docs/harnesses.md`. `friday job next` and `job done` work whoever is picked. Things that need a logged-in tool or the user are in `PENDING.md` (local only, if present).
