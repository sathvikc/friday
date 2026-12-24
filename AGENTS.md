# Working on Friday

Friday is a personal AI that lives inside the AI apps a person already uses (Devin, GitHub Copilot, Codex, Claude Code and others; "harnesses" here). It gives them one memory, one set of rules and one set of skills, and works in the background. All of it is text in `~/.friday`, which Friday writes into each harness's own global settings.

This page is for anyone who changes Friday, person or agent. Read it to the end before you start.

## Before you change something

- [How it works](docs/contributing/how-it-works.md) is ten minutes and saves an hour.
- [Decisions](docs/contributing/decisions.md) says why things are as they are. Don't undo one without new information.
- [Roadmap](docs/contributing/roadmap.md) is what's next.
- [Harness facts](docs/contributing/harness-facts.md) before you touch a harness, [Wording](docs/contributing/prompting.md) before you touch what one is told.
- `PENDING.md`, if it's there: notes for this computer only, never pushed.

## Commands

You need Node 22 or newer.

```sh
npm install
npm test                                 # builds, then runs every test in throwaway homes
npm run build                            # dist/src/cli.js is what `friday` starts
HOME=$(mktemp -d) node dist/src/cli.js   # try it without touching your own settings
node scripts/pictures.mjs                # draw docs/images again, after a build
```

`npm test` never signs in anywhere. What it can't show is in [testing on a real computer](docs/contributing/testing.md).

## Rules

**What Friday is**

- No runtime dependencies. Only `typescript` and `@types/node`, for development.
- Nothing tied to one stack, company, system or role, examples in help and skills included. Harnesses are the exception, as data.
- Anyone may use it, not only developers. Messages say what happened and what to do next, in plain words.
- It is a personal AI, not only a memory: it knows the user, follows their rules, learns, keeps their skills and runs their agents, the same in every harness. Permission rules, secret scanning and general coding advice are the harness's job.
- Never bundle or download a model.

**What Friday writes**

- Never into a project's files. Only global, user-level places.
- Everything it installs is called `friday*` or sits between `friday:start` and `friday:end`, and `friday doctor --files` finds it.
- Never over something the user wrote. A shared file gets a marked part, backed up first and removed cleanly. If the harness reads a folder, use a file of Friday's own.

**How the code is written**

- All reading and writing goes through `Ctx` (`src/lib/context.ts`), so tests can use a made-up home, clock and system. Print Friday's words with `say`, content with `ctx.out`.
- A harness is data. If one needs something new, add a field to `HarnessSpec`, never `if (id === 'x')`.
- Paths go through `resolvePath`, with a Windows form where it differs and a test with `platform: 'win32'`.
- A new command goes in `src/ui/help.ts` and `src/commands/`. A new setting is a default and a line in `SETTINGS`. Never rename a setting: an older Friday may read the same file.
- `dist/src/cli.js` must keep its place. Links, hooks, schedules and MCP entries on people's computers point to it. `harnesses/builtin.ts` stays too: older versions look for it to know a Friday.
- Each change in behavior gets a test in the file for its area.

**Words**

- "Harness" is Copilot, Devin and the like. "Tool" is a script in `tools/` or an MCP tool.
- What a harness is told follows [Wording](docs/contributing/prompting.md): never "You are X", nothing about plans or progress reports.
- A fact about a harness comes from its documentation or from running it, and goes into harness facts with the version.
- Docs and messages are written for a person: short sentences, the point first, bold only for what someone looks for.

**Commits**

- Angular style (`fix(setup): …`), a body that says why, one line of history, no merge commits.
- Bump the version with a change people will notice. Don't commit `dist/`.

## Where things are

`src/cli.ts` finds the handler for a command. Everything else is in a folder:

| Folder | What's in it |
|---|---|
| `commands/` | a handler for each command, by group |
| `app/` | what those do as a whole: `setup`, `status`, `doctor`, the MCP server (`mcp`), Friday's own build and updates (`self`), the new-version line (`notice`) |
| `memory/` | saving and finding: `memory` (remember, teach, forget), `scopes` (projects, topics), `facts` (what is known about a project), `repeats` (commands run again and again), `inbox` (what waits for a yes), `learned`, `corrections`, `soul`, `review`, `ideas`, `search`, `archive` and `transcripts` (chats), `import` |
| `harnesses/` | all that is known about each harness (`builtin`, `types`), and finding one: `presence` (is it here), `source` (which one called), `clis` (its command), `models`, `hello` |
| `install/` | writing into a harness: `install`, `instructions`, `templates`, `hooks` (writes them), `run-hook` (what they do), `user-hooks` (the user's own), `mcp-register`, `codex-sandbox`, `subagents`, `backup`, `pullback` (lines somebody wrote into Friday's part), `changes` |
| `background/` | the round: `schedule`, `job` (plans and runs learning), `distill` (asks the model and checks its answer), `runner` (calls a harness), `programs` (agents), `digest` (what they found), `agent-draft`, `activity`, `curator` (the weekly tidy), `usage`. Without a command: `handout` (jobs given to a chat), `tickets` (which are out), `catchup` (keeps them out of what is learned), `app-schedule` |
| `tools/` | the user's own scripts (`tools`), and the ones to be written (`toolqueue`) |
| `home/` | `~/.friday` itself: `config`, `layout` (where things are), `home`, `upgrade` and `gone` (older homes) |
| `ui/` | what people see: `ui` (one look), `prompts` (questions), `args`, `help`, `editor` |
| `lib/` | the outside world: `context` (home, clock, output), `fsx` (files), `git`, `block` (the marked part of a file), `frontmatter`, `render`, `envfile` (`.env`), `scrub` (secrets) |

Each file starts with a comment that says what it owns.

## Trying a real harness

After changing what is written for a harness, look at it with the harness's own commands, in a home of its own. None of these needs a sign-in:

```sh
export HOME=$(mktemp -d)
node dist/src/cli.js install --yes
copilot instruction list; copilot skill list
devin rules list; devin rules show AGENTS; devin skills list
claude mcp list; codex mcp list
```

`scripts/try-wording.mjs` compares wordings on a signed-in harness. It asks first, because it uses a model.

`scripts/check-headless.mjs` lists the tools a harness offers the model in background runs. It's free and needs no sign-in: the real command runs against a stand-in. Run it when a harness's `headless` command or its version changes.
