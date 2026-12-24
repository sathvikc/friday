# How Friday works

This is for people who change Friday. For using it, see [the docs page](../README.md).

Friday is a command-line program that runs for a moment and stops. There is no server and no resident process. It keeps one folder of text, `~/.friday`, and writes what a harness needs into that harness's own settings.

```mermaid
flowchart LR
  chat["A chat in any harness"] -->|"remember, teach"| home[("~/.friday")]
  home -->|"instructions, skills, hooks"| next["The next chat, in any harness"]
  home -->|"recall"| chat
  chat -->|"copied when it ends"| home
  home -->|"every 15 minutes: read finished chats, run agents"| job["Background round"]
  job --> home
```

## Getting memory into a harness

**The instruction file.** For each harness Friday renders one text from a template (`src/install/templates.ts`), the four files SOUL, USER, RULES and MEMORY, and the last three days of notes. It goes into the file that harness always reads. The content itself goes in, not a pointer to it: agents skip "go read this file". Claude Code is the exception, because it resolves `@imports`, so it reads `~/.friday` live.

A harness with a folder for instructions gets a file that is Friday's. Where there is one shared file, Friday owns the part between two markers and leaves the rest alone. Every `remember`, `teach` or edit renders all harnesses again.

Claude Code and Codex mostly run large models, so they get the short template, about a third smaller (`lean.harnesses`). The others get longer guidance too.

**The start hook** (`friday hook start`). Instructions are the same everywhere, so they can't say what happened in this project. The harness runs this hook when a chat starts, and Friday prints: text for the model in use, up to three new findings, up to three things that wait for a yes, the list of topics, and for the project its rules, summary, open work, confirmed facts and older notes.

**The prompt hook** (`friday hook prompt`). It compares what the person typed with each topic's words and adds the topics that match, two at most and each once a chat. The first message also brings in up to three notes that clearly match. No model is involved. Copilot runs it for the first message only.

**The end hook** (`friday hook end`, and before a harness shortens a long chat). It copies the chat into `memory/sessions/`.

A hook must never get in the way: it prints only the context, exits 0 and logs its failures to `~/.friday/.cache/hooks.log`.

## Getting memory out of a chat

An agent can call Friday in two ways. The MCP server (`friday mcp`) runs outside the agent's sandbox, and each of its tools runs the matching command inside the same process, so the two can't differ. The terminal command works everywhere, also where a company has MCP switched off.

Agents never say who they are. Friday looks at which process started it, then at the variables each harness sets, and stamps the note: `[devin/opus · pricing]`.

Codex's sandbox can't write outside the project, so installing adds `~/.friday` as the one other folder it may write to.

**Chats.** Each harness stores chats in its own format, and some delete them after a while. `src/memory/transcripts.ts` finds what the person typed and what the AI answered, and `src/memory/archive.ts` keeps that as one Markdown file a chat. Only changed chats are copied again.

**Searching.** `recall` ranks lines with BM25: how rare a word is, how many of the words match, word forms, and newer before older. It knows no synonyms beyond a few everyday ones. The AI that asks gives three wordings, and the AI that saves adds other words for the note. When notes don't answer it, the copied chats are searched.

## The background round

`friday job run` is started by launchd, a systemd timer or cron, or the Task Scheduler, every 15 minutes, and by a chat when the last round is older than that. One lock covers the whole round, and every model call counts toward `job.callsPerDay`. In order:

1. **Activity:** run the user's own tools that report what's going on, and log what changed. No model.
2. **Agents** that are due. A check prints what needs attention; nothing printed means nothing happens. An item the check no longer prints is ticked off, so nobody is reminded of something that's done.
3. **Tool drafts** from the ideas agents noted.
4. **Learning.** Read every transcript once without a model and plan: skip chats with hardly any typing, take projects with new work first, then the busiest, and inside a project the oldest first, so the newest chat has the last word. Then ask the user's harness, in an empty folder and with as few tools as it allows ([which are left](harness-facts.md)), to pull out notes, facts, open work and rules.
5. **The weekly tidy**, when it's due and nothing else is going on.

**Without a command to run.** A round needs the harness's terminal command. Where there is none, a chat does the model's part: `friday job next` prints a job, the chat's model answers, and `friday job done` takes the answer back (`next_job` and `finish_job` in MCP). Picking, checking and saving go through the same code as in a round. The chat is one the person asked to catch up, or one the harness's app started on its own schedule; both follow the skill `friday-catch-up`.

A job goes out in parts of 15 KB, because harnesses cut long output. The code that `job done` needs stands at the very end, so an answer to half a job isn't saved. A job is lent for 30 minutes, then the next chat can have it.

A job holds text from other chats, so a catch-up must not be learned from. Everything these two commands print starts with a stamp, and harnesses keep what a command printed. Every transcript reader goes through `withoutCatchUps` in `src/background/catchup.ts`, which drops the part of a chat from the message that led to a stamp up to the next message.

What a model says is a claim. Facts about a project wait until three chats agree. One that a later chat contradicts is fixed if that chat shows what holds now, dropped if little depends on it, and otherwise kept and marked as in doubt. A rule for everywhere waits for the user.

A repository is known by its git remote (`owner/repo`), so clones, worktrees and forks share one memory.

## Harnesses are data

Everything Friday knows about a harness is one `HarnessSpec` (`src/harnesses/types.ts`): where it reads instructions and skills, how hooks look, where chats are, how to run it without a terminal. The built-in ones are in `src/harnesses/builtin.ts`, and a user's own are JSON files of the same shape. If a harness needs something new, extend the spec. Never write `if (id === 'codex')`.

What each value rests on is in [harness facts](harness-facts.md), and how the instructions are worded is in [wording](prompting.md).

## The code

`src/` has a folder for each part above: `install/` writes into harnesses, `memory/` saves and finds, `background/` does the round, `harnesses/` holds the specs. [AGENTS.md](../../AGENTS.md#where-things-are) has the whole map.

## Leaving no mess

Everything Friday puts outside `~/.friday` is called `friday*` or carries its markers, so `friday doctor --files` can list it. Each install, sync and uninstall first backs up what it may touch. Uninstalling gives a shared file back byte for byte and removes empty folders that Friday made.

`~/.friday` is a git repository that commits by itself after each change, which is what `friday undo` uses.

The template language is tiny: `{{x}}`, `{{#if x}}…{{else}}…{{/if}}` and `{{#unless x}}`.
