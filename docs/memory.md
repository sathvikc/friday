# Which file holds what

Friday keeps everything in `~/.friday`: four files at the top that every harness reads, everything it learns under `memory/`, what waits on you under `inbox/`, and what you or your agents built in `skills/`, `tools/`, `agents/`, `hooks/` and `programs/` (each created on first use). Each file has one job, one writer, and a fixed way of reaching your harnesses. When something "didn't stick" or landed in the wrong place, this page says where it should have gone. The agents get a short version of this table in every harness (the "Where each kind of thing goes" list in the instructions, and the `friday-teach` skill).

## The table

| File | Holds | Who writes it | How harnesses see it |
|---|---|---|---|
| `SOUL.md` | Who the AI is: its name (`- Name:`), how it talks, what it's here for, its boundaries | You only (`friday edit soul`). Agents never edit it | In every harness's instructions |
| `USER.md` | Who you are: role, team, stack, what you own | You, `friday teach --as user`; background learning adds to the part under "Learned from your chats" | In every harness's instructions (capped) |
| `RULES.md` | How the AI should work, in your words: "always", "never", "I prefer" | `friday teach --as rule`, accepted `friday review` proposals, you | In every harness's instructions (capped) |
| `MEMORY.md` | The few facts nearly every session needs | You, `friday teach --as memory`; background learning adds to its learned part | In every harness's instructions (capped, small on purpose) |
| `memory/journal/<day>.md` | Everything else learned along the way: decisions, causes, how a system works, where work stands. One dated line each, tagged with harness and project | `friday remember` (agents, unasked), the background job (`#distilled`), hooks | Last 3 days in every harness (what agents wrote on purpose); the current project's older notes at session start; up to 3 that match a chat's first message; the rest through `recall` |
| `memory/projects/<name>.md` | One project: a repo (keyed by its git remote, so clones, worktrees and forks share it), or else the folder you work in. **Summary**: where work stood at the last sessions, rewritten by the job. **Preferences**: how you want work done in it, in your words. **Learned**: the job's notes, pending until 3 sessions confirm them (`[x]`); when a later one says a note no longer holds it is fixed in place (`was: …`) when that session shows what holds now, dropped (`[-]`) when removing it affects little, otherwise kept in doubt (`[?]`, still shown, marked). **Counted**: commands run in 3 sessions, or failed in 2. Lines you add yourself are kept | `friday teach --project`, the background job (summary, learned, preferences it heard in your words; `friday facts scan` for counts), you | At session start there: preferences, the summary, then confirmed and counted facts; `friday project show` |
| `memory/topics/<name>.md` | One subject or concept that crosses projects (email, the monthly newsletter, a client). Front matter: `description`, `when` (phrases that bring it in), optionally `projects` (projects it always applies to). Then your notes, **Preferences** and **Learned** | `friday topic add`, `friday teach --topic`, the background job (learned notes and preferences it heard, a new topic for a subject that holds beyond one project), you | Added to the prompt when what you type names it (`when` or its name, whole words, at most 2 per prompt, once per session); at session start in a project it lists; a one-line index of topics at every start; `recall`, `friday topic show` |
| `memory/corrections.md` | What you corrected in the AI's work, in your words, with the days it happened | The background job; you can edit or delete a line | Never directly: the second chat with the same correction puts a rule in `friday review` |
| `memory/activity/<day>.md` | What happened in the systems you follow, as your own tools report it | The background job, model-free (`friday agent show activity`), from `activity.sources` | Through `recall` and `friday agent show activity` |
| `skills/<name>/` | Steps you repeat: a weekly report, a month-end close, setting up a new client | `friday teach --skill`, you | Installed into every harness's skills folder |
| `archived/<kind>/` | What you removed, and skills, tools and topics the weekly tidy set aside after 120 days unused or merged into another skill. Never deleted | `friday <thing> remove`, the weekly tidy | `friday undo` right after, or `friday curator restore <name>`; archived topics are still recalled |
| `tools/<name>/` | A script that answers one question about one of your systems (orders that are late, rooms free on Friday), printing only the needed fields. Never a token or cookie: those come from an env var or keychain command | Agents with skill `friday-create-tool` when you ask; background work drafts from `inbox/tools.md`; you keep a draft with `friday tool approve` | Kept tools are listed in every harness's instructions; agents run them with `friday tool run` or MCP `run_tool` |
| `programs/*.md` | Agents you asked for: what to look at, when (on a schedule or once), what to prepare. None ship | Agents with skill `friday-create-agent` when you ask, `friday agent add`, or you | Run by the background job; results in `inbox/digest.md` |
| `agents/<name>.md` | Subagents: a role a harness can hand a piece of work to (a reviewer, a release-notes writer) | Agents with skill `friday-create-agent` when you ask, or you | Written into each harness's agents folder as `friday-<name>` |
| `hooks/<name>/HOOK.md` | A script a harness runs on an event: session start, each prompt, before or after a tool call | Agents with skill `friday-create-hook` when you ask, or you | Registered in each harness's hooks under its own event name |
| `inbox/prep/*.md` | Plans an agent drafted for you to review, one per item. Nothing is started | Agents with `then: prepare` | Named in the digest line; the agent reads it when you say to go ahead |
| `inbox/agent.md` | Open work from earlier sessions | The background job | The next session in that project starts with it |
| `inbox/user.md` | Rules proposed from your chats, with your own words as evidence | The background job | `friday review` |
| `inbox/digest.md` | What agents found, and what the weekly tidy marked or set aside | Agents, the weekly tidy | Session start (a few new items a day), `friday review` |
| `inbox/ideas.md` | Skills, agents, subagents and hooks an agent suggested, one line each, open, done or declined | `friday suggest` (agents, when you say not now), the background job (at most one per session, when work plainly repeats) | Session start asks about them once a day; `friday ideas` |
| `inbox/tools.md` | Tool ideas agents noted mid-task, one line each, with a status (proposed, drafted, approved, blocked, rejected) | `friday tool want` (agents, unasked), the background job, `approve`/`reject` | `friday tool queue`; a ready draft is announced in the digest |
| `memory/sessions/` | Every harness's sessions as plain conversation; `saved/` holds conversations an agent saved | Hooks, `friday archive`, `friday save-conversation` | Through `recall` |
| `memory/imports/<harness>/` | Copies of what each harness already knew | `friday harness import` | Through `recall` |
| `.env` | Tokens and session cookies for your tools, `NAME=value` per line. Read on every run, so edits need no restart. Git-ignored | You | Never shown to agents; a tool's script gets its one value as `FRIDAY_SECRET` |
| `instructions/` | Your own additions per harness and per model, or the whole template | You | Rendered into each harness, or added at session start for a model |

## Scopes

Memory applies by context, narrowest first when they differ:

| Scope | Where | Applies |
|---|---|---|
| Global | `USER.md`, `RULES.md`, `MEMORY.md` | Every session in every harness |
| Project | `memory/projects/<name>.md` | Sessions in that repo (any clone or fork) or folder |
| Topic | `memory/topics/<name>.md` | When a prompt names it, or in the projects it lists |
| Dated | `memory/journal/`, `memory/activity/`, `memory/sessions/` | When searched (`recall`); the last 3 days of the journal everywhere |

A shared project's own rules beat all three for the work in it. A preference the background job hears for one project or one topic, in your own words, is saved there directly and noted in the journal; one meant for everywhere waits in `friday review`, because it changes every session.

`friday status` shows what runs in the background, what waits on you, what you built, and where your recent projects stand.

## Deciding where something goes

- **Is it about the AI's personality or tone?** `SOUL.md`, and only you write it. If you ask an agent "be blunter from now on", it saves that as a rule; edit the soul when you want the personality itself to change.
- **Is it about you?** `USER.md`. "I lead the support team", "I look after billing".
- **Is it how you want work done?** In your words, at the narrowest scope that fits: one project (`teach --project`), one subject (`teach --topic <name>`), or everywhere (`RULES.md`). A shared project's own conventions still win for the work in it; your rules fill the gaps.
- **Is it knowledge about one subject you come back to across projects?** A topic.
- **Does nearly every session in every harness need it?** `MEMORY.md`, and only when you ask to keep it for good. Everything in it costs tokens in every session, so it stays small.
- **Anything else worth knowing later?** The journal, through `remember`. It is dated, tagged with the harness and project, and `recall` finds it.
- **Steps?** A skill.
- **A role a harness should hand work to?** A subagent (`agents/`).
- **Something to check on every prompt, tool call or session?** A hook (`hooks/`).
- **A script that fetches something from one of your systems?** A tool. Mid-task, an agent only notes the idea (`tool want`); the tool is drafted later.
- **Already in the project, its documents or another system?** Leave it there. Friday is personal memory; it never writes project files.

## Why it's split this way

- Files loaded into every harness are capped, so they stay worth their tokens. Project and topic memory only cost tokens where they apply, so they can hold more. The journal and archives are unlimited because they're only read when searched.
- USER, MEMORY and SOUL have two parts: yours on top, and "Learned from your chats" below it. Yours always wins: a learned line never repeats or replaces one of yours and only uses the room yours leave. Edit a learned line and it becomes yours; delete one and it isn't learned again. RULES has no learned part: how the AI must work waits for your yes (`friday review`).
- SOUL starts short and general, for any role: a name, four lines on tone, and what the AI is here for. Friday adds to it only what you said about how it should come across; an agent never rewrites it.
- Hermes draws the same lines (SOUL for the persona, USER for you, MEMORY for what the agent learned, AGENTS.md for the project). Friday adds RULES, because in a company your rules for how work is done matter as much as facts about you, and the journal, because most of what's learned is only needed when it's searched for.
