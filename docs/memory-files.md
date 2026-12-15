# Which file holds what

Friday keeps everything in `~/.friday`. Each file has one job, one writer, and a fixed way of reaching your tools. When something "didn't stick" or landed in the wrong place, this page says where it should have gone. The agents get a short version of this table in every tool (the "Where each kind of thing goes" list in the instructions, and the `friday-teach` skill).

## The table

| File | Holds | Who writes it | How tools see it |
|---|---|---|---|
| `IDENTITY.md` | The AI's name and vibe | You (`friday edit identity`) | In every tool's instructions |
| `SOUL.md` | Who the AI is: how it talks, what it values, its boundaries | You only (`friday edit soul`). Agents never edit it | In every tool's instructions |
| `USER.md` | Who you are: role, team, stack, what you own | `friday teach --as user`, accepted `friday review` proposals, you | In every tool's instructions (capped) |
| `RULES.md` | How the AI should work, in your words: "always", "never", "I prefer" | `friday teach --as rule`, accepted `friday review` proposals, you | In every tool's instructions (capped) |
| `MEMORY.md` | The few facts nearly every session needs | `friday teach --as memory`, you | In every tool's instructions (capped, small on purpose) |
| `journal/<day>.md` | Everything else learned along the way: decisions, causes, how a system works, where work stands. One dated line each, tagged with tool and project | `friday remember` (agents, unasked), the background job (`#distilled`), hooks | Last 3 days in every tool (what agents wrote on purpose); the current project's older notes at session start; the rest through `recall` |
| `facts/<project>.md` | What sessions in one project showed. **Learned**: the job's notes, pending until 3 sessions confirm them (`[x]`), when a later one says it no longer holds: fixed in place (`was: …`) when it shows what holds now, dropped (`[-]`) when removing it affects little, otherwise kept in doubt (`[?]`, still shown, marked). **Counted**: commands run in 3 sessions, or failed in 2 | The background job (`friday facts scan` for counts); you, by editing lines | Confirmed and counted facts first at session start in that project; `friday facts` |
| `activity/<day>.md` | What happened in your trackers and code hosts: PRs opened, merged, reviewed; tickets assigned and moved; whatever your sources report | The background job, model-free (`friday activity`), from `activity.sources` | Through `recall` and `friday activity` |
| `topics/*.md` | Long-lived notes by subject, when the journal isn't enough | You | Through `recall` |
| `skills/<name>/` | Steps you repeat: a deploy, a release, a triage | `friday teach --skill`, you | Installed into every tool's skills folder |
| `archived/<kind>/` | Skills, tools and topics the curator archived after 120 days unused, or merged into another skill. Never deleted | The curator | `friday curator restore <name>`; archived topics are still recalled |
| `tools/<name>/` | A script that answers one question about one of your systems (GitLab MR threads, Argo CD apps out of sync), printing only the needed fields. Never a token or cookie: those come from an env var or keychain command | Agents with skill `friday-create-tool` when you ask; background work drafts from `inbox/tools.md`; you keep a draft with `friday tool approve` | Kept tools are listed in every tool's instructions; agents run them with `friday tool run` or MCP `run_tool` |
| `programs/*.md` | Agents you asked for: what to look at, when (on a schedule or once), what to prepare. None ship | Agents with skill `friday-create-agent` when you ask, or you | Run by the background job; results in `inbox/digest.md` |
| `agents/<name>.md` | Subagents: a role a tool can hand a piece of work to (a reviewer, a release-notes writer) | Agents with skill `friday-create-agent` when you ask, or you | Written into each tool's agents folder as `friday-<name>` |
| `hooks/<name>/HOOK.md` | A script a tool runs on an event: session start, each prompt, before or after a tool call | Agents with skill `friday-create-hook` when you ask, or you | Registered in each tool's hooks under its own event name |
| `prep/*.md` | Plans a program drafted for you to review, one per ticket. Nothing is started | Programs with `then: prepare` | Named in the digest line; the agent reads it when you say proceed |
| `inbox/agent.md` | Open work from earlier sessions | The background job | The next session in that project starts with it |
| `inbox/user.md` | Proposed edits to USER and RULES, with your own words as evidence | The background job | `friday review` |
| `inbox/digest.md` | What agents found, and what the curator marked or archived | Agents, the curator | Session start (a few new items a day), `friday digest` |
| `inbox/ideas.md` | Skills, agents, subagents and hooks an agent suggested, one line each, open, done or declined | `friday suggest` (agents, when you say not now), the background job (at most one per session, when work plainly repeats) | Session start asks about them once a day; `friday ideas` |
| `inbox/tools.md` | Tool ideas agents noted mid-task, one line each, with a status (proposed, drafted, approved, blocked, rejected) | `friday tool want` (agents, unasked), the background job, `approve`/`reject` | `friday tool queue`; a ready draft is announced in the digest |
| `sessions/`, `conversations/` | Every tool's sessions as plain conversation; conversations an agent saved | Hooks, `friday archive`, `friday save-conversation` | Through `recall` |
| `imports/<tool>/` | Copies of what each tool already knew | `friday import` | Through `recall` |
| `.env` | Tokens and session cookies for tools and Jira, `NAME=value` per line. Read on every run, so edits need no restart. Git-ignored | You | Never shown to agents; a tool's script gets its one value as `FRIDAY_SECRET` |
| `instructions/` | Your own additions per tool and per model, or the whole template | You | Rendered into each tool, or added at session start for a model |

## Deciding where something goes

- **Is it about the AI's personality or tone?** `SOUL.md`, and only you write it. If you ask an agent "be blunter from now on", it saves that as a rule; edit the soul when you want the personality itself to change.
- **Is it about you?** `USER.md`. "I'm on the payments team", "I own the ledger service".
- **Is it how you want work done?** `RULES.md`, in your words. A repo's own conventions still win for that repo's code, commits, branches and PRs; your rules fill the gaps.
- **Does nearly every session in every tool need it?** `MEMORY.md`, and only when you ask to keep it for good. Everything in it costs tokens in every session, so it stays small.
- **Anything else worth knowing later?** The journal, through `remember`. It is dated, tagged with the tool and project, and `recall` finds it.
- **Steps?** A skill.
- **A role a tool should hand work to?** A subagent (`agents/`).
- **Something to check on every prompt, tool call or session?** A hook (`hooks/`).
- **A script that fetches something from one of your systems?** A tool. Mid-task, an agent only notes the idea (`tool want`); the tool is drafted later.
- **Already in the repo, its docs or the ticket?** Leave it there. Friday is personal memory; it never writes project files.

## Why it's split this way

- Files loaded into every tool are capped, so they stay worth their tokens. The journal and archives are unlimited because they're only read when searched.
- Curated files (USER, RULES, MEMORY) have one writer path that names the target, so nothing the background job reads in a chat becomes a rule without your yes (`friday review`).
- SOUL and IDENTITY are hand-written because they decide how every answer sounds; an agent rewriting them would drift.
- Hermes draws the same lines (SOUL for the persona, USER for you, MEMORY for what the agent learned, AGENTS.md for the project). Friday adds RULES, because in a company your rules for how work is done matter as much as facts about you, and the journal, because most of what's learned is only needed when it's searched for.
