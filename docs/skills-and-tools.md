# Skills, tools and the rest

You write each of these once, in `~/.friday`, and Friday puts it into every harness in the form that harness reads. The easy way is to ask: "make a skill of how we just did this". Your AI knows how to write them, shows you what it made, and Friday installs it.

| | What it is | Example | Folder |
|---|---|---|---|
| [Skill](#skills) | steps to follow | how you write your weekly status update | `skills/` |
| [Tool](#tools) | a small script that answers one question | which orders are late | `tools/` |
| [Subagent](#subagents) | a role a harness hands work to | a proofreader | `agents/` |
| [Hook](#hooks) | a check that runs on every prompt or action | never delete outside this folder | `hooks/` |
| [Server](#servers-a-browser-and-more) | an ability for every harness | using a web browser | `friday.json` |
| [Agent](background.md#agents-of-your-own) | work done without you | a Monday summary | `programs/` |

If your AI notices that something is worth keeping, it says so in one line and builds it only if you agree. Ideas you put off wait in `friday review`.

## Skills

```sh
friday skill add status-update --description "when writing my weekly status update" - < steps.md
friday skill                 # list them, with when each was last used
friday skill update status-update
friday skill remove status-update
```

A harness picks a skill by its description, so say when to use it rather than what's in it. Installed skills are called `friday-<name>`, so you can tell them from your own, which Friday never touches.

## Tools

Your AI can reach many systems by itself, but it reads pages of raw data to find one line, every time again. A tool is a short script that makes the calls once and prints only the answer. In one test, 24 KB of raw data became 1.2 KB.

Ask for one: "make a tool that lists the orders that are late". Your AI looks at the system once, writes the script and tries it with you. From then on every harness can run it, and so can you:

```sh
friday tool run late-orders
```

Friday ships no tools and knows no systems, because everyone uses different ones.

**Signing in.** A tool uses, in this order: the system's own API with a token, a command you're already signed in to, or, if your company allows it, the cookie of your browser session. Tokens and cookies go in `~/.friday/.env`, one `NAME=value` a line. The file is read on every run, so a fresh token works at once, and it stays out of the folder's git history. A tool can also ask your keychain. Friday won't run a tool that has a secret written into its script.

**Ideas for tools.** In the middle of other work your AI only notes that a tool would help. Background work then writes a draft. Drafts run only when you try them, and you keep or drop them in `friday review`.

A tool that changes something is marked `writes: true` and never runs in the background.

## Subagents

A subagent is a colleague with one job. Ask "make me a proofreader", and your harness can hand texts to it. It is one file, `~/.friday/agents/proofreader.md`:

```
---
description: Reads a text for mistakes. Use before anything is sent.
---
Point out errors and unclear sentences. Don't rewrite the text.
```

`only: claude, copilot` keeps it to some harnesses. A setting that only one harness has goes in as `claude.tools: Read, Grep`.

## Hooks

A rule asks your AI to do something. A hook makes sure, because the harness runs it every time. Ask for one, or write `~/.friday/hooks/<name>/HOOK.md` beside a script:

```
---
on: pre-tool
match: Bash
copilot.match: bash|powershell
devin.match: exec
run: node ./check.mjs
---
Stops commands that delete outside the project.
```

`on` is `start`, `prompt`, `pre-tool`, `post-tool`, `stop`, `end` or `compact`. The script gets the harness's own data as JSON on its input, and exit code 2 stops the action. Harnesses name their actions differently, so `match` can be set for each. Codex asks you to trust a new hook in `/hooks` before it runs it.

## Servers: a browser and more

An MCP server gives an AI a new ability. Friday adds one to all your harnesses at once:

```sh
friday server add browser                    # use a web browser (Microsoft's Playwright)
friday server add calendar -- <command>      # any other
friday server remove browser
```

Servers you added to a harness yourself are left alone. For using your whole desktop there is no ready-made server yet: add the one you trust.

After changing any of these by hand, run `friday sync`.
