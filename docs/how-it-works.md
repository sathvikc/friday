# How Friday works

The details behind the [README](../README.md): what is where, what each harness gets, and what runs when. Why it is built this way is in [decisions.md](decisions.md); what was checked about each harness is in [harnesses.md](harnesses.md).

```
~/.friday/                    git repo: every change has history, `friday undo` reverts it
  SOUL.md                     who your AI is, how it comes across and what it's here for
  USER.md  RULES.md           who you are, how it should work everywhere (`friday teach` appends)
  MEMORY.md                   long-term facts (small on purpose, capped)
  friday.json                 every setting; `friday config` lists them, and editing the file works too
  .env                        tokens and cookies for your tools, read on every run; git-ignored
  memory/                     everything Friday learns, by scope
    projects/<name>.md        one project, a repo or a folder: where work stood, your preferences there, learned and counted facts (`friday teach --project`, `friday project show`)
    topics/<name>.md          one subject across projects: notes, preferences, learned facts; added when a prompt names it (`friday topic`, `teach --topic`)
    journal/YYYY-MM-DD.md     dated notes from every harness (`friday remember`)
    activity/YYYY-MM-DD.md    what happened in your trackers and code hosts, logged by code, no model (`friday agent show activity`)
    sessions/                 every harness's sessions as plain conversation; saved/ holds the ones an agent saved
    corrections.md            what you corrected, and in how many chats; the second makes it a proposed rule
    imports/<harness>/        copies of what each harness already knew (`friday harness import`)
  inbox/                      what waits on you or on the next session
    agent.md                  open work the background job found; the next session in that project starts with it
    user.md                   rules background learning proposes (`friday review`)
    digest.md                 what your background agents found, newest day first; tick a line or `friday review`
    tools.md                  tool ideas agents noted mid-task, drafted in the background (`friday tool queue`)
    ideas.md                  skills, agents, subagents and hooks an agent suggested (`friday ideas`)
    prep/*.md                 plans an agent prepared for you to review; nothing is started
  skills/<name>/SKILL.md      shared skills, installed into every harness
  tools/<name>/               small scripts agents wrote for your systems (TOOL.md + script; `friday tool`)
  agents/<name>.md            subagents, written into each harness's own agents folder as friday-<name> (`friday sync`)
  hooks/<name>/HOOK.md        your hooks, registered in each harness under that harness's event name
  programs/*.md               agents you asked for, run by the background job on a schedule or once (`friday agent`)
  archived/                   what you removed, and what the weekly tidy set aside for disuse
  instructions/               your own template or per-harness and per-model additions, when you write them
  harnesses/*.json            plug in more harnesses, one file each
```

`friday init` creates only the four files, `friday.json`, `.env` and `inbox/`; the rest appears when something is written there. A home made before December 2026 is moved into this layout on the next command, without losing a line.

`friday status` shows what runs in the background (learning, your agents, the weekly tidy), what waits on you (proposals, ideas, tool drafts, digest items, open tasks), what you built (skills, tools, subagents, hooks, topics) and where your recent projects stand. `friday doctor` checks the install, and says so when a harness has had chats but never ran Friday's hooks (Codex waits until you approve them).

Which kind of fact goes in which file, and who writes it, is in [memory-files.md](memory-files.md). Every harness gets the short version in its global instructions.

Friday renders one instruction file per harness from `base.md` plus your memory, then puts it where that harness reads **global** instructions:

| Tool | Instructions | How | Skills |
|---|---|---|---|
| Devin (CLI + Devin Local) | `~/.config/devin/AGENTS.md` (Windows: `%APPDATA%\devin\`) | managed block, content inlined | `~/.agents/skills` |
| GitHub Copilot (VS Code, CLI, app) | `~/.copilot/instructions/friday.instructions.md` | own file, content inlined | `~/.agents/skills` |
| Codex | `~/.codex/AGENTS.md` (or `AGENTS.override.md` if you use one) | managed block, content inlined | `~/.agents/skills` |
| Claude Code | `~/.claude/rules/friday.md` | own file, `@~/.friday/*.md` imported live | `~/.claude/skills` |
| Antigravity | `~/.gemini/GEMINI.md` | managed block, content inlined | `~/.agents/skills` |
| Gemini CLI | `~/.gemini/GEMINI.md`, one part for both | managed block, content inlined | `~/.agents/skills` |
| opencode | `~/.config/opencode/AGENTS.md` | managed block, content inlined | `~/.agents/skills` |

Setup lists Antigravity, Gemini CLI and opencode only when they are on your computer. Antigravity (its app, its editor and the command `agy`) and Gemini CLI read the same instruction file, so Friday keeps one part in it that names both, and removing one leaves it for the other. Antigravity gets instructions, skills, subagents, MCP, hooks and saved chats; it does no background work, and its hooks are written from Google's docs: its engine has been run with Friday, the app, the editor and `agy` have not. Gemini CLI gets everything the first four get. Since June 18, 2026 it needs a Gemini Code Assist Standard or Enterprise license or a paid API key: Google moved free, Google AI Pro and Ultra accounts to Antigravity CLI. opencode gets instructions and skills: Friday can't read its chats or add notes to them, so its instructions ask the AI to search and save by itself. Any other harness is [one file](#adding-a-harness).

**Content is put into each harness, not referenced.** Agents skip "go read this file" instructions, so Devin, Copilot and Codex get your soul, profile, rules and memory rendered in, and Friday re-renders them after every change. Claude Code is the exception: it resolves `@imports` itself, so it reads `~/.friday` live. Each harness also gets wording tuned to how its own system prompt works (see [prompting.md](prompting.md)).

- **Your files are safe.** In a shared file Friday only owns the text between `<!-- friday:start -->` and `<!-- friday:end -->`, snapshots everything it's about to change (`friday backup`), and `friday uninstall` returns the file byte-for-byte. Where a tool supports a folder of instruction files, Friday uses its own file and never touches yours.
- **What you write into Friday's part isn't lost.** That part is made new at every change. A line you, or the harness, wrote into it goes to `friday review` first, where a yes makes it a rule everywhere.
- **One skills folder for most harnesses.** Devin, Copilot, Codex and most of the others read `~/.agents/skills`, so skills are installed once there instead of being duplicated. Skills you wrote yourself are never overwritten.
- **Repo files are never touched.** Personal memory never goes into `.github/copilot-instructions.md` or a project `AGENTS.md`.
- **Easy to find and clean up.** Skills are always `friday-*` (`friday teach --skill month-end` installs `friday-month-end`), Friday's own files are `friday*`, shared files carry `friday:start`/`friday:end` markers, and `friday doctor --files` lists all of it.
- `COPILOT_HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR` and `FRIDAY_HOME` are honoured.

### What a session starts with

1. **The instruction file** (above): soul, you, your rules, memory, the last few days of notes agents wrote on purpose, and the saved tools. Re-rendered after every `remember`, `teach` or edit. Tools in `lean.harnesses` in `friday.json` (by default Claude Code and Codex, which mostly run frontier models) get the core guidance only, about a third shorter; Devin and Copilot also get the longer guidance. The `friday-*` skills carry the same detail for every harness.
2. **The start hook** (`friday hook start`, once per session and again after a clear or compaction) adds: per-model instructions; up to 3 new digest lines; up to 3 things waiting for your OK (rules learned from your chats, ideas an agent suggested), each shown once a day; your topic index; and in a project, your preferences there, where work stood at the last sessions, topics bound to it, open work left, then what earlier sessions showed: facts that held up first (`memory/projects/<name>.md`), then older notes agents wrote on purpose.
3. **The prompt hook** (`friday hook prompt`, Claude Code, Codex and Devin on each prompt; Copilot on the first) adds a topic when what you typed names it: its description, your preferences and notes, and what sessions showed. At most 2 topics a prompt, each once a session.
4. **Your first message** brings in up to 3 older notes that clearly match it (600 characters at most), dated and marked as records to check, not orders. At least two words have to match, and what the start already showed isn't repeated. `friday config context.firstMessage false` turns it off.
5. **`recall`** for everything else, on demand: journal, topics, activity, every past session.

Background learning, when it is on, distills finished sessions into notes (journal, and pending facts that 3 sessions must confirm before an agent sees them; one that a later session contradicts is fixed when that session shows what holds now, dropped only when removing it affects little, and otherwise kept in doubt, marked), counts commands run or failing again and again in a project (no model; a repeated query to a system becomes a tool idea), open work (`inbox/agent.md`), facts about you (the learned part of `USER.md`, `MEMORY.md` and `SOUL.md`), proposed rules (`inbox/user.md`, kept only through `friday review`) and, when work plainly repeats, an idea for a skill, tool or agent (`inbox/ideas.md`).

### Skills, subagents, hooks and agents in each harness

You write each once in `~/.friday`; `friday sync` puts it where each harness reads it, in that harness's format. The `friday-create-*` skills tell any agent how to write one.

| You write | Devin | Copilot | Codex | Claude Code |
|---|---|---|---|---|
| Skill `skills/<n>/SKILL.md` (`friday-create-skill`) | `~/.agents/skills/friday-<n>` | `~/.agents/skills/friday-<n>` | `~/.agents/skills/friday-<n>` | `~/.claude/skills/friday-<n>` |
| Subagent `agents/<n>.md` (`friday-create-agent`) | `~/.config/devin/agents/friday-<n>.md` | `~/.copilot/agents/friday-<n>.agent.md` | `~/.codex/agents/friday-<n>.toml` | `~/.claude/agents/friday-<n>.md` |
| Hook `hooks/<n>/HOOK.md` (`friday-create-hook`) | `SessionStart`, `PreToolUse`, … in `~/.config/devin/config.json` | `sessionStart`, `preToolUse`, … in `~/.copilot/hooks/friday.json` | `SessionStart`, `PreToolUse`, … in `~/.codex/hooks.json` | same names in `~/.claude/settings.json` |
| Background agent `programs/<n>.md` (`friday-create-agent`) | run by the background job, in whichever harness is the runner | | | |
| Tool `tools/<n>/` (`friday-create-tool`) | listed in every harness's instructions; run with `friday tool run` or MCP `run_tool` | | | |

A hook's `on` is one of `start`, `prompt`, `pre-tool`, `post-tool`, `stop`, `end`, `compact`; `match` filters tool calls (a regex on the tool's own tool name, so `<harness>.match` sets it per harness). Its script gets the tool's JSON on stdin and answers in that harness's way: exit 2 blocks in all four. Files Friday didn't write are never overwritten.

Agents reach memory two ways. `friday install` registers an **MCP server** named `friday` (tools `recall`, `remember`, `teach`, `status`, `topic`, `save_conversation`, `run_tool`, `want_tool`, `suggest`) through each harness's own CLI (`devin mcp add -s user`, `copilot mcp add`, `codex mcp add`, `claude mcp add --scope user`). The tool starts it itself, outside the agent's command sandbox. And every harness gets **plain terminal commands**, which work even where an org has MCP disabled:

```
friday recall "march prices" "increase agreed" "new rates spring"
friday remember "Prices go up 4% in March, agreed with Sam" --also "rates, increase, customers, new list"
friday teach "never send anything before I read it"
friday teach --project "dates are day first here"
friday teach --topic email "sign with my first name"
friday teach --skill month-end --description "Closing the month" - < steps.md
friday forget "march prices" --yes
```

**Every session is kept as plain conversation in `~/.friday/memory/sessions/<harness>/<month>/`**: one markdown file per Claude Code, Codex, Copilot CLI, VS Code Copilot, or Devin CLI session on this machine, with the user's and the agent's messages word for word and nothing else (no tool calls, tool output or injected context). Friday refreshes it before each `recall` and with `friday archive`; only changed sessions are rewritten, and the copy outlives the tool deleting its own transcript (Devin Desktop and cloud sessions aren't readable). `memory/sessions/` is in `~/.friday`'s git repo, readable by you only, word for word by default. Set `"scrub": true` in `~/.friday/friday.json` to replace secrets (keys, tokens, passwords) with `[redacted:…]` markers before anything is written; the next refresh scrubs the files already there, but git history keeps what was committed before, so turn it on before you push `~/.friday` anywhere. Delete a file and it stays deleted, though git history keeps it. **When memory has nothing, `recall` searches these sessions** and points at the exact file and line. Inside a sandbox that can't write `~/.friday`, it reads the tools' transcripts directly instead. `--deep` searches both every time. To keep a session for good, ask the agent to run **`/friday-save-conversation`**. In Claude Code, Codex, Copilot CLI and Devin CLI, Friday copies the user and assistant messages from the session's own transcript, word for word and without tool noise, into `memory/sessions/saved/`, where every harness's `recall` finds them. Where Friday can't read the session (VS Code Copilot's active session, Devin Desktop, cloud sessions) the agent writes the conversation out verbatim instead.

**Codex's sandbox can't write outside the workspace**, so `friday install codex` adds `~/.friday` to `[sandbox_workspace_write].writable_roots` in `~/.codex/config.toml` (inside a marked block, removed on uninstall). Every other path stays read-only. If you use permission profiles, Friday prints the one line to add instead of editing your profile. When an agent saves memory from inside a sandbox, the note lands at once; other harnesses' files refresh at the next `friday sync` outside it.

Agents never say who they are. Friday works out which harness ran the command (process tree first, then the env vars each harness sets), plus the model when the harness exposes it and the project (the repo, or else the folder), and stamps the note: `- 09:30 [devin/opus · pricing] Prices go up 4% in March`. `recall` shows that stamp, so you know where a memory came from. `--from <harness>` exists as an override and is rarely needed.

Every change re-renders every installed harness immediately, so something taught in Copilot is known in Devin's next session.

**Session hooks** (on by default, `"hooks": false` in `friday.json` turns them off). At session start (in Copilot, with the first prompt), every harness gets the notes from earlier sessions in the current project, which global instructions can't carry, plus any instructions you wrote for the session's model (`instructions/model/<prefix>.md`). At session end, and before Claude Code, Codex or Copilot compact the context, Friday captures the session: by default it refreshes that harness's sessions in the archive, `memory/sessions/` (`"capture": "full"`), kept by Friday whatever the tool later deletes; or one journal line pointing at the transcript (`"pointer"`); or nothing (`"off"`). `~/.friday` is readable only by you. Codex runs new hooks only once you approve them in `/hooks`.

**Import.** Setup lists the instructions and memories your harnesses already have and asks whether to copy them: your own global instructions from each harness (never Friday's own block) and their local memory (Claude Code's auto memory, Codex memories, Devin rules). The copies go into `~/.friday/memory/imports/`, where `recall` finds them at once. `friday harness import` does it again later.

**Without a terminal command.** Background work runs your harness's own command. When there is none, setup offers what there is instead: the command inside the harness's app, if it has one; the app's own schedule, while the app is open; or you say "catch up with Friday" in any chat. In the last two Friday hands each job to that chat (`friday job next`), its model does it, and Friday checks and saves the answer (`friday job done`). `friday status` shows what waits. A catch-up is never learned from, counted or kept: Friday marks everything it hands out, and leaves out the part of a chat between the message that asked for it and your next one.

**Background learning.** Off until you turn it on, in setup or with `friday agent on learning`, and pick which harness does it. Then a round runs every 15 minutes through your computer's scheduler (launchd, a systemd user timer or cron, Task Scheduler) and distills finished chats with that harness's own command, headless: no API key, nothing saved as a session. The text of those chats goes to the model you picked in that harness, as it does when you chat there. It plans before it spends: it reads every transcript once without a model, skips sessions you barely typed in, starts with projects you're working in now, then your busiest, and reads each project's sessions oldest first, so a newer session always has the last word; several sessions of one project go in a single call. A repo is known by its git remote (`owner/repo`), so every clone, worktree and fork of it shares one memory. Calls are capped per round and per day (3 and 40), so a long history fills in over days instead of using up your quota.

**When it runs.** Nothing stays running. Your computer starts a round every 15 minutes, and a chat you open starts one too when the last is older than that. Rounds stop while the computer sleeps or is off, and an agent that missed its hours runs once, later the same day. After a restart it comes back by itself on macOS, Windows and Linux, once you sign in. `friday status` tells you if your computer's scheduler has it switched off, and `friday sync` turns it back on. On Windows a window can flash for a moment when a round starts. On Linux it stops when you sign out, unless your account may keep running (`loginctl enable-linger`).

What it learns, and where it goes:

- Notes land in the journal; facts about one project in its file, with a short summary of where work stood; facts about a subject in its topic; open work in `inbox/agent.md`.
- When you correct the AI, the correction is noted in `memory/corrections.md` with your words. The second chat where you correct the same thing proposes it as a rule; one alone waits. A rule you already have, and had to repeat in 3 chats, comes with the suggestion to make it a hook, which a harness can't forget. An idea for a skill or an agent also needs two chats.
- What you said about yourself goes under "Learned from your chats" in `USER.md`, `MEMORY.md` or `SOUL.md`, with your own words as evidence. What you write yourself stays above it and always wins: a learned line never repeats, replaces or crowds out yours, a line you edit becomes yours, and one you delete isn't learned again.
- A preference you stated for one project or one topic is saved there. A rule meant for everywhere waits for `friday review`, where you answer Yes, No or Later and can type what you mean, like "only for email"; the harness you picked for background work turns that into the rule and where it applies, and `friday undo` takes it back. A dropped one stays in `inbox/user.md` as `[-]` with your reason, and isn't suggested again; delete the line to allow it.

**Who does it.** `friday agent update learning` asks for a harness, a model and an effort (or, for a model that routes itself such as Copilot's Fusion, a profile), and you can add more than one: *in order* uses the next only when the first fails or is out of quota, *take turns* spreads the calls over all of them. One that is out of quota rests for an hour before it is tried again. `friday agent update learning --with copilot/fusion/balance claude/haiku/low` answers it in one line. `friday harness models` lists what each harness takes and says how to see the names in the harness itself (Devin doesn't tell Friday its models, so you type the name as it shows it); it reads Codex's and Copilot's own lists, so new models show up without a Friday update. Right after you pick one, setup offers to test it: it asks for a hello, one small model call, and says in plain words what went wrong (not signed in, a model it doesn't take, out of quota) with the harness's own words beside it. `friday agent test` does the same later. A harness's app or editor extension doesn't include its terminal command; when that is missing, setup shows how to install it and goes on by itself once it's there. In `friday.json`, `models` also takes prices from your own contract:

```json
"job": {
  "runners": [{ "tool": "copilot", "model": "fusion", "tier": "balance" }, { "tool": "claude", "model": "haiku", "effort": "low" }],
  "order": "in-order"
},
"models": { "codex": [{ "id": "gpt-6-luna", "price": { "input": 0.2, "output": 1.6 } }] }
```

`recall` searches words, not meaning. The AI that asks knows the meaning, so it gives the question in three wordings at once, and the one that saves a note adds a few other words for it (`also: …`). A note has to match enough of a wording to show, so a question memory has no answer to brings back little. Notes from the project you're in rank a bit higher, and the same note shows once.

It ranks results with BM25: word forms match (`deploying` finds `deployment`), everyday abbreviations match (`docs`, `config`, `mtg`), lines matching more of the query rank first, and newer notes win ties.

**Tools for your systems.** Friday has none built in, because everyone works with a different mix. Instead, agents build small tools. A tool is a folder in `tools/` with a `TOOL.md` (what it returns, how it signs in) and a zero-dependency script that makes the calls once and prints only the fields that answer the question, so the next time costs one call and a few hundred characters (in one test, 24 KB of raw JSON became 1.2 KB). Sign-in is, in order: the system's official API with a narrow token; a command you're already signed in to; or, for an internal app where your company allows it, your browser session's cookie sent to the same JSON API the web page calls, never scraped HTML. Tokens and cookies never go in the tool's folder or in `friday.json`: `secretEnv` names one, and you set it in `~/.friday/.env` (`ORDERS_TOKEN=...`). That file is read on every run, so a new or refreshed cookie works at once with nothing to restart, and it's in `.gitignore`. An environment variable works too, and `secretCommand` can read a keychain instead. The script gets the value as `FRIDAY_SECRET`. A tool whose files look like they hold a secret doesn't run. An expired sign-in exits 3, and Friday tells you which variable to refresh. Every agent sees the tools you kept in its rules and runs them through `friday tool run` or the MCP tool `run_tool`.

An agent doesn't stop a task to build one. When it notices a tool would help, it notes the idea in one line (`friday tool want <name> "<system, calls, fields>"`, MCP `want_tool`) and carries on. The next job run drafts it with your own tool, headless with its tools off, and the digest tells you it's ready. A draft doesn't run in the background or reach any agent's rules until you try it (`friday tool run`) and keep it (`friday tool approve`). `friday tool reject` drops it for good. Ask an agent to build one now and it uses skill `friday-create-tool`.

**Activity log.** Friday knows no system itself: everyone works with different ones. Each job run first polls the sources you put in `activity.sources`, with code and no model: each a saved tool (`{"id": "orders", "tool": "my-orders"}`) or a command that prints JSON lines (`key`, `title`, `state`, `kind`, `ref`, `url`, `created`, `updated`, `closed`, and anything else you want kept). Each change (opened, a new state, closed) is written once to `activity/<day>.md`, dated when it happened, so `recall` answers "what did I do last week" without a model. A source that fails keeps its last known state, so nothing reads as gone because the network was down.

**Agents.** Friday ships none. `friday agent add "every Friday at 4, remind me to write my report"` has the harness you picked for background work write one from a sentence; it shows you the result, and it stays off until `friday agent on <name>`. That way can't bring in a command to run. For one that needs a script or a new tool, ask any of your harnesses ("every morning, list what waits for my approval"; "tonight, summarize this week's requests") and it writes a file in `programs/` with skill `friday-create-agent`; there is nothing to register or start. An agent has a schedule (`every: 1h`, optionally `hours` and `days`; `at: 8:30` or `at: 8:30, 17:00` for a time of day; `at: 2027-01-05 9:00` or `every: once` for a single run; `after: <agent>` to run when another one has finished), a check, and what to do with what it finds. The check is a saved tool (`tool: <name>`, `args: ...`), your own command (`command: ["..."]`), or none, when the agent's job is the item itself. A check prints one item per line, as text or JSON (`key`, `title` or `text`, `url`, `updated`, and any detail a prepare step should see); no output, or a last line of `{"wakeAgent": false}`, means nothing to do. Checks run without a model. `then: digest` writes a line; `then: prepare` also has the harness you picked, run headless with its tools off, draft something per item in `inbox/prep/`, one model call each from the daily budget. What agents find lands in `inbox/digest.md`. A run starts within 15 minutes of its time, or when the computer wakes. The one that prepares something also gets its own last result, and the result of the agent it runs after, so it can say what's new. After three failures in a row a line in your next chat says so. The check says how things stand now: what it no longer prints, because you or someone else dealt with it, is ticked off as solved, not nagged about. An item comes back only after `remind` hours, and a line you tick stays done until the item changes. The next session in any harness mentions up to three new items once a day. Nothing is sent or changed: when you say to go ahead, the AI checks where it stands first and does only that.

**One run at a time.** Every background run holds one lock, so two model calls never overlap, and every call comes out of `job.callsPerDay`. Order: the activity poll, agents, tool drafts, distilling sessions, then the weekly tidy.

**The weekly tidy.** Agents keep making skills, tools and topic notes. Once a week, and only after two hours with no session changing (the first look only starts the clock), it marks those unused for 60 days as stale in the digest and moves those unused for 120 to `archived/`. It never deletes: `friday curator restore <name>` brings one back, git keeps the history, and archived topics are still found by `recall`. Use means a recall hit, a tool run, or a session or saved conversation that names the skill. When the skills changed since its last look, one model call finds skills that teach the same procedure and merges each group into one, archiving the rest. Pinned items (`pinned: true` in front matter, or `friday curator pin <name>`) and Friday's own skills are left alone. Settings are under `curator` in `friday.json`, including `runners` for a cheaper model than the job's.

**Abilities for every harness.** `friday server add <name> -- <command...>` registers an MCP server in every installed harness through its own CLI, and `friday sync` keeps it there; `friday server remove <name>` takes it out of all of them. Servers you added to a tool by hand are never touched. `friday server add browser` is a preset for browser use (`npx -y @playwright/mcp@latest`). Computer use has no preset yet: add the server your company approves under any name.

### A harness you don't have yet

Pick one that isn't on this computer and Friday only notes it, under `waiting` in `friday.json`: no files, no folders. Nothing runs to watch for it. When Friday runs anyway, it takes one quick look: the next `friday` command you run in a terminal adds it and says so, and a chat starting in another harness mentions it. `friday install <harness>` adds it at once. If Friday just can't find it, `friday install <harness> --anyway` adds it at once. A folder that holds only Friday's own files never counts as the harness, and `friday uninstall` removes the folders Friday made, when they are empty.

### Adding a harness

Setup's last choice, "Mine isn't listed", and `friday harness prompt` give you a prompt to paste into the new harness, or into any AI that can run commands. It points to `friday harness guide`, which holds every step, so it works where Friday's skills aren't installed yet. If none of your AIs can run commands, follow that guide yourself. Or ask one that Friday is in already ("add Acme to Friday"): skill `friday-add-harness` has it read the new harness's help and docs, write the file for it, check it and install it. By hand:

```
friday harness new acme --like claude   # start from the built-in it most resembles; paths move under ~/.acme
friday harness check acme               # what each part would do here; refuses another harness's hooks file
friday install acme --dry-run
```

A harness is one file. Drop `~/.friday/harnesses/<id>.json` with the same shape as the built-ins (`friday harness --json`), and `friday harness add <id>` works; nothing in Friday has to change, and the file is all another person needs. One with a built-in id replaces the built-in, for when a harness moves its config before Friday catches up. A file with a mistake is skipped, and `friday status`, `sync` and `doctor` name the file and what's wrong; everything else goes on. Files in `~/.friday/adapters`, the older folder, still work.

```json
{
  "id": "acme",
  "name": "Acme Internal Agent",
  "detect": { "paths": ["~/.acme"], "bins": ["acme"] },
  "instructions": { "mode": "block", "path": "~/.acme/RULES.md" },
  "skills": { "dir": "~/.agents/skills" },
  "capabilities": { "mcp": false, "hooks": false, "skills": true, "headless": false, "transcripts": false },
  "overlay": "Anything only this harness should hear."
}
```

**When the file can't describe it.** Friday reads chats that are a JSON object per line, and writes hooks in the shapes of Claude Code, Copilot and Antigravity. For any other, add a small script beside the file, in whatever language you have:

```json
"script": ["node", "./acme.mjs"],
"transcripts": { "format": "script" },
"hooks": { "format": "script", "file": "~/.acme/hooks.conf", "events": { "start": "session_begin" } }
```

Friday runs it with one word, and it prints the answer. It never writes: Friday does, so backups, dry runs and uninstall work as always. Leave out the words you don't need.

| Word | It gets | It prints |
|---|---|---|
| `chats` | | a JSON line per chat: `id`, `updated`, and `started` and `folder` if known |
| `chat <id>` | | a JSON line per message: `role` (`user` or `assistant`), `text` |
| `hooks` | `text` (the hooks file) and `hooks` (each `event`, `command`, `timeout`, `match`) | the whole file with exactly those of Friday's in it |
| `event` | what the harness gave the hook | `session`, `folder`, `prompt`, `model`; nothing if it uses those names already |
| `answer` | `event` and `context` | what the harness wants back; nothing if plain text will do |

It has 20 seconds for chats, 5 for `hooks` and 3 for the last two, which run while a chat waits. When it fails, the chat goes on without Friday's notes, the hooks file stays as it was, chats already saved stay saved, and `friday doctor` says what went wrong. `friday harness check <id>` tries it first, writing nothing.

The template engine is deliberately tiny: `{{var}}`, `{{#if x}}…{{else}}…{{/if}}`, `{{#unless x}}`. Instructions adapt to what each harness can do (`caps.skills`, `caps.hooks`, …), not only to its name.
