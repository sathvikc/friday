# friday

One personal AI across the coding tools you already have at work: **Devin, GitHub Copilot (VS Code, CLI and the Copilot app), Codex and Claude Code**. macOS, Windows and Linux.

Personal agents like OpenClaw and Hermes aren't an option at most companies. The approved coding tools are. Friday turns them into one assistant with a single soul, memory and set of skills, all living in `~/.friday`. It brings no new runtime, no API keys and no vendor for security to review: just markdown files and a small CLI with zero runtime dependencies.

```
git clone https://github.com/sathvikc/friday ~/.local/share/friday
cd ~/.local/share/friday && npm install && npm link   # or: npm i -g github:sathvikc/friday
friday init --name Jarvis
friday install                   # pick which tools to combine (found ones pre-selected); writes ~/.local/bin/friday
friday update                    # later: pull, build and sync in one step
friday teach "I'm a backend engineer on the payments team"
friday teach "always open PRs as drafts"
```

Open Devin, Copilot or Codex: each one knows who it is, who you are, your rules and what happened recently, and can save new memories back for the others.

What makes it one personal AI, and where each piece stands:

| | |
|---|---|
| **Memory** | Done. One memory every tool reads and writes; sessions are archived and distilled in the background; `recall` searches all of it. |
| **24/7** | Done. A background job runs every 15 minutes. Agents you ask for run there on a schedule or once (`programs/`); a weekly curator tidies what agents made. None ship: ask any tool for one (skill `friday-create-agent`). |
| **Browser use** | Done. `friday server add browser` gives every tool Microsoft's Playwright MCP. |
| **Computer use** | Plumbing done, no preset. `friday server add computer -- <command>` gives every tool the computer-use MCP server your company approves. |

## How it works

```
~/.friday/                    git repo: every change has history, `friday undo` reverts it
  SOUL.md                     who your AI is (name, vibe, personality); hand-written
  USER.md  RULES.md           who you are, how it should work everywhere (`friday teach` appends)
  MEMORY.md                   curated long-term facts (small on purpose, capped)
  friday.json                 installed tools, size caps, settings
  .env                        tokens and cookies for tools and Jira, read on every run; git-ignored
  memory/                     everything Friday learns, by scope
    projects/<repo>.md        one repo: where work stood, your preferences there, learned and counted facts (`friday teach --project`, `friday facts`)
    topics/<name>.md          one subject across repos: notes, preferences, learned facts; added when a prompt names it (`friday topic`, `teach --topic`)
    journal/YYYY-MM-DD.md     dated notes from every tool (`friday remember`)
    activity/YYYY-MM-DD.md    what happened in your trackers and code hosts, logged by code, no model (`friday activity`)
    sessions/                 every tool's sessions as plain conversation; saved/ holds the ones an agent saved
    imports/<tool>/           copies of what each tool already knew (`friday import`)
  inbox/                      what waits on you or on the next session
    agent.md                  open work the background job found; the next session in that project starts with it
    user.md                   what the background job proposes for USER and RULES (`friday review`)
    digest.md                 what programs found, newest day first; tick a line or `friday digest done`
    tools.md                  tool ideas agents noted mid-task, drafted in the background (`friday tool queue`)
    ideas.md                  skills, agents, subagents and hooks an agent suggested (`friday ideas`)
    prep/*.md                 plans an agent prepared for you to review; nothing is started
  skills/<name>/SKILL.md      shared skills, installed into every tool
  tools/<name>/               small scripts agents wrote for your systems (TOOL.md + script; `friday tool`)
  agents/<name>.md            subagents, written into each tool's own agents folder as friday-<name> (`friday sync`)
  hooks/<name>/HOOK.md        your hooks, registered in each tool under that tool's event name
  programs/*.md               agents you asked for, run by the background job on a schedule or once (`friday program`)
  archived/                   skills, tools and topics the curator archived for disuse (`friday curator restore`)
  instructions/               your own template or per-tool and per-model additions, when you write them
  adapters/*.json             plug in more tools without code
```

`friday init` creates only the four files, `friday.json`, `.env` and `inbox/`; the rest appears when something is written there. A home made before December 2026 is moved into this layout on the next command, without losing a line.

`friday status` shows what runs in the background (the job, your programs, the curator), what waits on you (proposals, ideas, tool drafts, digest items, open tasks), what you built (skills, tools, subagents, hooks, topics) and where your recent projects stand. `friday doctor` checks the install.

Which kind of fact goes in which file, and who writes it, is in [docs/memory-files.md](docs/memory-files.md). Every tool gets the short version in its global instructions.

File names follow the convention OpenClaw and Hermes converged on, except that OpenClaw's `AGENTS.md` is `RULES.md` here, because every coding tool already uses `AGENTS.md` for project instructions.

Friday renders one instruction file per tool from `base.md` plus your memory, then puts it where that tool reads **global** instructions:

| Tool | Instructions | How | Skills |
|---|---|---|---|
| Devin (CLI + Devin Local) | `~/.config/devin/AGENTS.md` (Windows: `%APPDATA%\devin\`) | managed block, content inlined | `~/.agents/skills` |
| GitHub Copilot (VS Code, CLI, app) | `~/.copilot/instructions/friday.instructions.md` | own file, content inlined | `~/.agents/skills` |
| Codex | `~/.codex/AGENTS.md` (or `AGENTS.override.md` if you use one) | managed block, content inlined | `~/.agents/skills` |
| Claude Code | `~/.claude/rules/friday.md` | own file, `@~/.friday/*.md` imported live | `~/.claude/skills` |

**Content is put into each tool, not referenced.** Agents skip "go read this file" instructions, so Devin, Copilot and Codex get your soul, profile, rules and memory rendered in, and Friday re-renders them after every change. Claude Code is the exception: it resolves `@imports` itself, so it reads `~/.friday` live. Each tool also gets wording tuned to how its own system prompt works (see [docs/prompting.md](docs/prompting.md)).

- **Your files are safe.** In a shared file Friday only owns the text between `<!-- friday:start -->` and `<!-- friday:end -->`, snapshots everything it's about to change (`friday backup`), and `friday uninstall` returns the file byte-for-byte. Where a tool supports a folder of instruction files, Friday uses its own file and never touches yours.
- **One skills folder for three tools.** Devin, Copilot and Codex all read `~/.agents/skills`, so skills are installed once there instead of being duplicated. Skills you wrote yourself are never overwritten.
- **Repo files are never touched.** Personal memory never goes into `.github/copilot-instructions.md` or a project `AGENTS.md`.
- **Easy to find and clean up.** Skills are always `friday-*` (`friday teach --skill deploy` installs `friday-deploy`), Friday's own files are `friday*`, shared files carry `friday:start`/`friday:end` markers, and `friday files` lists all of it.
- `COPILOT_HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR` and `FRIDAY_HOME` are honoured.

### What a session starts with

1. **The instruction file** (above): soul, you, your rules, memory, the last few days of notes agents wrote on purpose, and the saved tools. Re-rendered after every `remember`, `teach` or edit. Tools in `lean.harnesses` in `friday.json` (by default Claude Code and Codex, which mostly run frontier models) get the core guidance only, about a third shorter; Devin and Copilot also get the longer guidance. The `friday-*` skills carry the same detail for every tool.
2. **The start hook** (`friday hook start`, once per session and again after a clear or compaction) adds: per-model instructions; up to 3 new digest lines; up to 3 things waiting for your OK (rules or facts the background job learned, ideas an agent suggested), each shown once a day; your topic index; and in a repo, your preferences there, where work stood at the last sessions, topics bound to the repo, open work left, then what earlier sessions showed: facts that held up first (`memory/projects/<repo>.md`), then older notes agents wrote on purpose.
3. **The prompt hook** (`friday hook prompt`, Claude Code, Codex and Devin on each prompt; Copilot on the first) adds a topic when what you typed names it: its description, your preferences and notes, and what sessions showed. At most 2 topics a prompt, each once a session.
4. **`recall`** for everything else, on demand: journal, topics, activity, every past session.

The background job is what learns: after sessions end it distills them into notes (journal, and pending facts that 3 sessions must confirm before an agent sees them; one that a later session contradicts is fixed when that session shows what holds now, dropped only when removing it affects little, and otherwise kept in doubt, marked), counts commands run or failing again and again in a project (no model; a repeated query to a system becomes a tool idea), open work (`inbox/agent.md`), proposed rules and facts about you (`inbox/user.md`, kept only through `friday review`) and, when work plainly repeats, an idea for a skill, tool or agent (`inbox/ideas.md`).

### Skills, subagents, hooks and agents in each tool

You write each once in `~/.friday`; `friday sync` puts it where each tool reads it, in that tool's format. The `friday-create-*` skills tell any agent how to write one.

| You write | Devin | Copilot | Codex | Claude Code |
|---|---|---|---|---|
| Skill `skills/<n>/SKILL.md` (`friday-create-skill`) | `~/.agents/skills/friday-<n>` | `~/.agents/skills/friday-<n>` | `~/.agents/skills/friday-<n>` | `~/.claude/skills/friday-<n>` |
| Subagent `agents/<n>.md` (`friday-create-agent`) | `~/.config/devin/agents/friday-<n>.md` | `~/.copilot/agents/friday-<n>.agent.md` | `~/.codex/agents/friday-<n>.toml` | `~/.claude/agents/friday-<n>.md` |
| Hook `hooks/<n>/HOOK.md` (`friday-create-hook`) | `SessionStart`, `PreToolUse`, … in `~/.config/devin/config.json` | `sessionStart`, `preToolUse`, … in `~/.copilot/hooks/friday.json` | `SessionStart`, `PreToolUse`, … in `~/.codex/hooks.json` | same names in `~/.claude/settings.json` |
| Background agent `programs/<n>.md` (`friday-create-agent`) | run by `friday job`, in whichever tool is the runner | | | |
| Tool `tools/<n>/` (`friday-create-tool`) | listed in every tool's instructions; run with `friday tool run` or MCP `run_tool` | | | |

A hook's `on` is one of `start`, `prompt`, `pre-tool`, `post-tool`, `stop`, `end`, `compact`; `match` filters tool calls (a regex on the tool's own tool name, so `<tool>.match` sets it per tool). Its script gets the tool's JSON on stdin and answers in that tool's way: exit 2 blocks in all four. Files Friday didn't write are never overwritten.

Agents reach memory two ways. `friday install` registers an **MCP server** named `friday` (tools `recall`, `remember`, `teach`, `status`, `topic`, `save_conversation`, `run_tool`, `want_tool`, `suggest`) through each tool's own CLI (`devin mcp add -s user`, `copilot mcp add`, `codex mcp add`, `claude mcp add --scope user`). The tool starts it itself, outside the agent's command sandbox. And every tool gets **plain terminal commands**, which work even where an org has MCP disabled:

```
friday recall "ledger postgres"
friday remember "Ledger service moves to Postgres 17 in Q1"
friday teach "never force-push shared branches"
friday teach --project "squash-merge PRs here"
friday teach --topic kafka "use the shared consumer config"
friday teach --skill deploy-ledger --description "Deploy the ledger service" - < steps.md
friday forget "ledger postgres" --yes
```

**Every session is kept as plain conversation in `~/.friday/memory/sessions/<tool>/<month>/`**: one markdown file per Claude Code, Codex, Copilot CLI, VS Code Copilot, or Devin CLI session on this machine, with the user's and the agent's messages word for word and nothing else (no tool calls, tool output or injected context). Friday refreshes it before each `recall` and with `friday archive`; only changed sessions are rewritten, and the copy outlives the tool deleting its own transcript (Devin Desktop and cloud sessions aren't readable). `memory/sessions/` is in `~/.friday`'s git repo, readable by you only, word for word by default. Set `"scrub": true` in `~/.friday/friday.json` to replace secrets (keys, tokens, passwords) with `[redacted:…]` markers before anything is written; the next refresh scrubs the files already there, but git history keeps what was committed before, so turn it on before you push `~/.friday` anywhere. Delete a file and it stays deleted, though git history keeps it. **When memory has nothing, `recall` searches these sessions** and points at the exact file and line. Inside a sandbox that can't write `~/.friday`, it reads the tools' transcripts directly instead. `--deep` searches both every time. To keep a session for good, ask the agent to run **`/friday-save-conversation`**. In Claude Code, Codex, Copilot CLI and Devin CLI, Friday copies the user and assistant messages from the session's own transcript, word for word and without tool noise, into `memory/sessions/saved/`, where every tool's `recall` finds them. Where Friday can't read the session (VS Code Copilot's active session, Devin Desktop, cloud sessions) the agent writes the conversation out verbatim instead.

**Codex's sandbox can't write outside the workspace**, so `friday install codex` adds `~/.friday` to `[sandbox_workspace_write].writable_roots` in `~/.codex/config.toml` (inside a marked block, removed on uninstall). Every other path stays read-only. If you use permission profiles, Friday prints the one line to add instead of editing your profile. When an agent saves memory from inside a sandbox, the note lands at once; other tools' files refresh at the next `friday sync` outside it.

Agents never say who they are. Friday works out which tool ran the command (process tree first, then the env vars each tool sets), plus the model when the tool exposes it and the git project, and stamps the note: `- 09:30 [devin/opus · ledger-api] Ledger service moves to Postgres 17 in Q1`. `recall` shows that stamp, so you know where a memory came from. `--from <tool>` exists as an override and is rarely needed.

Every change re-renders every installed tool immediately, so something taught in Copilot is known in Devin's next session.

**Session hooks** (on by default, `"hooks": false` in `friday.json` turns them off). At session start (in Copilot, with the first prompt), every tool gets the notes from earlier sessions in the current project, which global instructions can't carry, plus any instructions you wrote for the session's model (`instructions/model/<prefix>.md`). At session end, and before Claude Code, Codex or Copilot compact the context, Friday captures the session: by default it refreshes that tool's sessions in the archive, `memory/sessions/` (`"capture": "full"`), kept by Friday whatever the tool later deletes; or one journal line pointing at the transcript (`"pointer"`); or nothing (`"off"`). `~/.friday` is readable only by you. Codex runs new hooks only once you approve them in `/hooks`.

**Import and the background job.** After you pick tools, `friday install` asks whether to import what they already know. Friday copies your own global instructions from each tool (never its own block) and their local memory: Claude Code's auto memory, Codex memories, Devin rules. The copies go into `~/.friday/memory/imports/`, where `recall` finds them at once. Saying yes also asks how far back the background job should read your sessions: 90 days by default, any number, or `all` (`--backfill <days|all>` answers it up front); saying no starts it from now. The job runs every 15 minutes through your OS scheduler (launchd, a systemd user timer or cron, Task Scheduler) and distills finished sessions with a tool you already have, run headless: no API key, nothing saved as a session. It plans before it spends: it reads every transcript once without a model, skips sessions you barely typed in, starts with projects you're working in now, then your busiest, and reads each project's sessions oldest first, so a newer session always has the last word; it sends several sessions of one project in a single call. A repo is known by its git remote (`owner/repo`), so every clone, worktree and fork of it shares one memory. Calls are capped per run and per day (3 and 40), so a long history fills in over days instead of using up your quota. Notes land in the journal; facts about one repo in its project file, with a short summary of where work stood; facts about a subject in its topic; open work in `inbox/agent.md`. A preference you stated for one repo or one topic is saved there and noted in the journal; facts about you and preferences meant for everywhere wait in `inbox/user.md` until you keep them with `friday review`. `friday job` shows the plan: which projects are next, how much is left and how many calls today used.

Install asks who does background work. By default every installed tool is tried in order, each with its cheapest capable setting: Copilot Fusion on the balance profile (Copilot routes each request itself; it retired the cheaper efficiency profile in December 2026), Codex `gpt-6-luna` at low effort, Claude Code `haiku` at low effort. A quota or login failure, or an answer that isn't usable, falls through to the next. `friday models` lists what each tool takes: context window, effort levels, routing tiers and, where known, price per million tokens. It reads Codex's and Copilot's own model lists, so new models show up without a Friday update. Pick with `friday job use copilot/fusion/balance claude/haiku/low`, or in `friday.json`, where `models` also takes prices from your own contract:

```json
"job": {
  "runners": [{ "tool": "copilot", "model": "fusion", "tier": "balance" }, { "tool": "claude", "model": "haiku", "effort": "low" }],
  "backfillDays": 90,
  "callsPerRun": 3,
  "callsPerDay": 40
},
"models": { "codex": [{ "id": "gpt-6-luna", "price": { "input": 0.2, "output": 1.6 } }] }
```

`recall` ranks results with BM25: word forms match (`deploying` finds `deployment`), common abbreviations match (`k8s`, `db`, `pg`), lines matching more of the query rank first, and newer notes win ties.

**Tools for your systems.** Friday doesn't assume GitHub or Jira: companies run GitLab, Bitbucket, Rally, Monday and their own internal apps. Instead, agents build small tools. A tool is a folder in `tools/` with a `TOOL.md` (what it returns, how it signs in) and a zero-dependency script that makes the calls once and prints only the fields that answer the question, so the next time costs one call and a few hundred characters (a test against this repo's GitHub API: 24 KB of raw JSON became 1.2 KB). Sign-in is, in order: the system's official API with a narrow token; a CLI you're already signed in to (`gh`, `glab`, `az`); or, for an internal app where your company allows it, your browser session's cookie sent to the same JSON API the web page calls, never scraped HTML. Tokens and cookies never go in the tool's folder or in `friday.json`: `secretEnv` names one, and you set it in `~/.friday/.env` (`GITLAB_TOKEN=...`). That file is read on every run, so a new or refreshed cookie works at once with nothing to restart, and it's in `.gitignore`. An environment variable works too, and `secretCommand` can read a keychain instead. The script gets the value as `FRIDAY_SECRET`. A tool whose files look like they hold a secret doesn't run. An expired sign-in exits 3, and Friday tells you which variable to refresh. Every agent sees the tools you kept in its rules and runs them through `friday tool run` or the MCP tool `run_tool`.

An agent doesn't stop a task to build one. When it notices a tool would help, it notes the idea in one line (`friday tool want <name> "<system, calls, fields>"`, MCP `want_tool`) and carries on. The next job run drafts it with your own tool, headless with its tools off, and the digest tells you it's ready. A draft doesn't run in the background or reach any agent's rules until you try it (`friday tool run`) and keep it (`friday tool approve`). `friday tool reject` drops it for good. Ask an agent to build one now and it uses skill `friday-create-tool`.

**Activity log and programs.** Each job run first polls what you did, with code and no model, from the sources in `activity.sources`: each a saved tool (`{"id": "gitlab", "tool": "gl-my-mrs"}`) or a command that prints JSON lines (`key`, `title`, `state`, `kind`, `ref`, `url`, `created`, `updated`, `closed`, `roles`). GitHub through `gh` (`activity.github: true`, Enterprise with `activity.github.host`) and Jira (`activity.jira`) are built in as shortcuts, off until you turn them on. Each event (opened, merged, reviewed, moved to In Progress) is written once to `activity/<day>.md`, dated when it happened, so `recall` answers "what did I do last week" without a model. A source that fails keeps its last known state, so nothing reads as closed because the network was down. Jira's token never goes in `friday.json`: put `JIRA_API_TOKEN` (or your `tokenEnv`) in `~/.friday/.env` or the environment, or give `tokenCommand`, such as a keychain lookup.

**Agents.** Friday ships none. Ask any of your tools for one ("every morning, list my merge requests nobody reviewed"; "tonight, summarize this week's incidents") and it writes a file in `programs/` with skill `friday-create-agent`; there is nothing to register or start. An agent has a schedule (`every: 1h`, optionally `hours` and `days`, or `every: once` for a one-off in the background), a check, and what to do with what it finds. The check is a saved tool (`tool: <name>`, `args: ...`), your own command (`command: ["..."]`, one item per line; empty output or a last line of `{"wakeAgent": false}` means nothing to do), a built-in check on the activity log (`stale-prs`, `review-requests`, `new-tickets`), or none, when the agent's job is the item itself. Checks run without a model. `then: digest` writes a line; `then: prepare` also has a tool you already have, run headless with its tools off, draft a plan per item in `inbox/prep/`, one model call each from the daily budget. What programs find lands in `inbox/digest.md`. Before raising anything, a program checks the current state: a PR you already updated, or a ticket you already opened a PR for, is marked resolved, not nagged about. An item comes back only after `remind` hours, and a line you tick stays done until the item changes. The next session in any tool mentions up to three new items once a day. Nothing is pushed, posted or opened: when you say proceed, open a PR or ask for approval, the agent checks the ticket and branch first and does only that.

The built-in checks read whatever source reports `kind: pr` or `kind: ticket` items with your `roles`, so they work for GitLab or Bitbucket once a tool reports them.

**One run at a time.** Every background run holds one lock, so two model calls never overlap, and every call comes out of `job.callsPerDay`. Order: the activity poll, agents, tool drafts, distilling sessions, then the curator.

**Curator.** Agents keep making skills, tools and topic notes. Once a week, and only after two hours with no session changing (the first look only starts the clock), the curator marks those unused for 60 days as stale in the digest and moves those unused for 120 to `archived/`. It never deletes: `friday curator restore <name>` brings one back, git keeps the history, and archived topics are still found by `recall`. Use means a recall hit, a tool run, or a session or saved conversation that names the skill. When the skills changed since its last look, one model call finds skills that teach the same procedure and merges each group into one, archiving the rest. Pinned items (`pinned: true` in front matter, or `friday curator pin <name>`) and Friday's own skills are left alone. Settings are under `curator` in `friday.json`, including `runners` for a cheaper model than the job's.

**Abilities for every tool.** `friday server add <name> -- <command...>` registers an MCP server in every installed tool through its own CLI, and `friday sync` keeps it there; `friday server remove <name>` takes it out of all of them. Servers you added to a tool by hand are never touched. `friday server add browser` is a preset for browser use (`npx -y @playwright/mcp@latest`). Computer use has no preset yet: add the server your company approves under any name.

## Commands

| | |
|---|---|
| `friday init [--name N]` | Create `~/.friday`. Safe to re-run: only missing files are created. |
| `friday install [tool…] [--all\|--yes]` | Add Friday to tools. Asks which ones (found tools pre-selected); `--yes` takes every found tool. |
| `friday uninstall [tool…] [--all]` | Remove cleanly. |
| `friday update [--check] [--branch]` | Moves Friday's clone to the newest release (a `vX.Y.Z` tag on origin), then `npm ci`, `npm run build` and `friday sync`. `--check` only says whether one is available. `--branch`, or `"update": {"channel": "branch"}` in friday.json, follows the branch the clone tracks instead; with no releases yet it does that anyway. Run it from any folder. |
| `friday version` | The version and the branch and commit this build came from; says when the clone moved on since the last build. `friday sync` prints it first. |
| `friday sync [--diff]` | Re-render after editing files in `~/.friday` by hand. Lists what changed in each tool by kind (instructions, skills, hooks, subagents, MCP) with line counts; `--diff` adds the changed lines. |
| `friday diff` | What a sync would change in each tool, line by line. Writes nothing. |
| `friday status` | What runs in the background, what waits on you, what you built, where your recent projects stand. |
| `friday doctor` | Memory size against caps, per-tool state (current / stale / missing), token cost. |
| `friday adapters [--json]` | Supported tools, paths, capabilities. |
| `friday render <tool>` | Print exactly what a tool receives. |
| `friday edit <soul\|user\|rules\|memory\|identity\|template>` | Open a memory file in your editor (`identity` opens SOUL.md), then sync every tool. |
| `friday template [--eject]` | Print the built-in template, or copy it to `~/.friday/instructions/base.md` to own it. |
| `friday remember / recall / teach / forget` | Memory, see above. `recall --deep` also searches past sessions. |
| `friday teach --project "…"`, `friday teach --topic <name> "…"` | A preference for this repo only, or for one subject wherever it comes up. |
| `friday topic [list \| show <name> \| new <name> [--description D] [--when "a, b"] [--projects "x"]]` | Topics: subjects your preferences and notes apply to across repos. |
| `friday archive` | Bring `~/.friday/memory/sessions`: every tool's sessions, messages only. `recall` does this itself. |
| `friday save-conversation [--title T] <--session \| - \| --file F>` | Save a verbatim conversation (agents run this via the skill). `--session` copies the calling Claude Code, Codex or Copilot CLI session from its transcript. |
| `friday backup [list\|create\|restore [n\|id]]` | Every install, uninstall and sync that changes files outside `~/.friday` snapshots them first; the last 5 sets are kept. `restore` puts files and the installed-tool list back (and is itself backed up). |
| `friday mcp` | The MCP server (stdio). Tools start it; you don't. `install --no-mcp` skips registering it. |
| `friday hook <start\|prompt\|end\|compact> --tool <id>`, `friday hook run <name> --tool <id>` | Session hooks and your own hooks. Tools run them; you don't. |
| `friday import [tool...]` | Copy what the tools already know into `~/.friday/memory/imports/` (install asks; this refreshes). |
| `friday job [status\|run\|on [--backfill <days\|all>]\|off]` | The background job that distills finished sessions. `--backfill` sets how far back it reads. |
| `friday job use <tool>[/model[/effort\|tier]] ...` | Who does background work, tried in order. |
| `friday models [tool...] [--refresh] [--json]` | Models each tool takes: context, effort levels, routing tiers, price. |
| `friday activity [log [--days n] \| poll \| status]` | What happened in your sources, logged without a model. `poll` refreshes now. |
| `friday tool [list \| queue \| run <name> [args…] \| new <name> \| want <name> "<note>" \| approve <name> \| reject <name>]` | Tools agents made for your systems, and ideas waiting to be drafted. `new` scaffolds one (`--auth token\|cookie\|cli\|none`, `--system`, `--description`). |
| `friday program [list \| run <name> \| on <name> \| off <name>]` | Agents in `programs/`. `run` runs one now, whatever its schedule. |
| `friday server [list \| add <name> [-- <command…>] \| remove <name>]` | MCP servers added to every tool. Preset: `browser`. |
| `friday curator [status \| run \| restore <name> \| pin <name> \| unpin <name>]` | The weekly tidy of unused skills, tools and topics. `run` runs it now. |
| `friday digest [--all] \| done <n,...>` | What agents found. `done` ticks items off. |
| `friday review [--accept 1,2] [--reject 3]` | Keep or drop what the job proposes for USER.md and RULES.md. |
| `friday facts [--all] \| facts scan` | What sessions in each project showed: learned facts (used once 3 sessions agree) and counted commands. `--all` adds pending and dropped ones; `scan` counts now. Edit `memory/projects/<repo>.md` freely. |
| `friday suggest <skill\|tool\|agent\|subagent\|hook> <name> "<why>"` | Keep an idea for later (agents run this when you say "not now"). A tool idea goes to the tool queue. |
| `friday ideas [--all] \| done <n,...> \| reject <n,...>` | Ideas waiting for your yes. A rejected idea is never suggested again. |
| `friday adapter new <id> [--like <tool>]`, `friday adapter check <id>` | Add a tool Friday doesn't ship (see Adding a tool). |
| `friday files` | Everything Friday wrote outside `~/.friday`. All of it is named `friday*` or sits between `friday:start`/`friday:end` markers. |
| `friday history`, `friday undo` | Memory change log and revert. |

`--dry-run` works everywhere.

## Adding a tool

Ask any of your tools to add one ("add Gemini CLI to Friday"): skill `friday-add-harness` has it read the new tool's help and docs, write the adapter, check it and install it. By hand:

```
friday adapter new acme --like claude   # start from the built-in it most resembles; paths move under ~/.acme
friday adapter check acme               # what each part would do here; refuses another tool's files
friday install acme --dry-run
```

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

Next steps live in [docs/roadmap.md](docs/roadmap.md) as one checklist. Shipped so far:

1. ✅ Core: home layout, renderer, adapters (Devin, Copilot, Codex, Claude Code), remember / recall / teach / forget, doctor, dry-run, git history, install picker, per-tool wording
2. ✅ Install backups (`friday backup`), source auto-detection, Codex sandbox access, transcript fallback for `recall`, `friday-save-conversation`, `friday files`
3. ✅ MCP server (`friday mcp`), registered through each tool's own CLI
4. ✅ Session hooks: project notes at start, capture at end and before compaction; BM25 recall
5. ✅ Import at install, background job that distills sessions into memory, `friday review`
6. ✅ Which fact goes in which file, in every tool's rules; activity log (GitHub, Jira, own commands); programs with a daily digest
7. ✅ No built-in tracker or code host: saved tools for any system (token, signed-in CLI, or an allowed session cookie), token-lean output, ideas noted mid-task and drafted in the background for you to keep
8. ✅ No built-in agents: skills `friday-create-agent` and `friday-create-tool`, agents that run once or on a schedule, the curator, MCP servers (browser use) in every tool, one background run at a time

Design decisions and their reasons are in [docs/decisions.md](docs/decisions.md). The verified per-tool facts behind all of this (paths, hook events, MCP formats, transcript locations, headless flags) are in [docs/harnesses.md](docs/harnesses.md).

## Development

```
npm install
npm test        # builds, then runs node:test against throwaway homes (CI: macOS, Windows, Linux)
```

Contributors and agents: start with [AGENTS.md](AGENTS.md).
