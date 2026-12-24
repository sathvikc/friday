# Friday

A personal AI that lives inside the AI apps you already use.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/idea-dark.svg">
  <img src="docs/images/idea-light.svg" width="880" alt="Friday in three apps. On Monday you tell it in Copilot that the report goes to Sam on Thursdays now. On Wednesday it knows that in Claude Code. In Codex it writes your weekly status update the way you taught it. Below them is what all three share: a folder of text on your computer with who you are, your rules, what you decided and your skills.">
</picture>

Friday knows who you are, how you like to work and what you decided last week. Open Copilot, Codex, Claude Code or Devin, and it's there, the same in each. It has no app of its own, so there's nothing new to open and no API key.

It was built first for people at companies, where a new AI agent often won't get approved. Anyone can use it, for any kind of work.

- **It knows you.** Tell it something in one app, and it knows it in the others. [Memory](docs/memory.md)
- **It works your way.** "Keep answers short" becomes a rule everywhere.
- **It can learn from your chats,** if you turn that on. A new rule for everywhere waits for your yes. [Learning](docs/background.md#learning-from-your-chats)
- **It keeps your skills and scripts.** Show it once how you write your weekly status update, and it can do that in every app. [Skills and tools](docs/skills-and-tools.md)
- **It works in the background.** `friday agent add "every Thursday at 4, remind me to write the report"` makes an agent. [Agents](docs/background.md#agents-of-your-own)

Two things you might expect from a personal AI aren't here. There is no phone app. And its background agents only report and prepare: they never send or change anything for you.

Friday calls the apps it lives in harnesses. It knows these:

- Devin, GitHub Copilot (VS Code, terminal and desktop app), Codex and Claude Code
- Antigravity, Gemini CLI and opencode, with [some parts missing](docs/harnesses.md)
- any other, [with one file](docs/harnesses.md#add-one-friday-doesnt-know)

It runs on macOS, Windows and Linux.

## Install

You need [git](https://git-scm.com/downloads) and [Node.js 22 or newer](https://nodejs.org/en/download).

```sh
# macOS and Linux
curl -fsSL https://raw.githubusercontent.com/sathvikc/friday/main/install.sh | bash
```

```powershell
# Windows
irm https://raw.githubusercontent.com/sathvikc/friday/main/install.ps1 | iex
```

A few questions follow. Enter takes the suggested answer, and nothing changes until you confirm at the end.

<img src="docs/images/setup.svg" width="780" alt="Setup in a terminal, played as a short film: six questions, a summary to confirm, then what was added to each harness.">

Now start a new chat in any of your harnesses and ask: "What do you know about me?"

## Use it

Mostly you just talk. Say "remember that Sam needs the list by January 20" or "from now on, keep answers short" in one harness, and new chats in the others have it. Ask "what did we decide about the prices?" and your AI looks it up.

The same works from a terminal:

```sh
friday remember "prices go up in March"      # a note, with today's date
friday teach "keep answers short"            # a rule for every chat
friday recall "price increase" "new rates"   # search notes and past chats
friday status                                # what's going on, and what waits for you
friday undo                                  # take back the last change
```

<img src="docs/images/recall.svg" width="780" alt="friday recall finds two notes about the price change. Each shows its day, the harness it came from and the project.">

`friday --help` lists the rest.

## My app already has a memory and automations

Keep them on. If that's the only AI app you use, they may be all you need, and Friday adds little.

With two or more, each app knows its own part of you, and you set each one up by itself. Friday is one place for all of them:

- **It's yours.** Everything is text in a folder on your computer. You can read it, change it and undo it, and it's still there when you switch to another app.
- **One setup.** A rule, a skill or a fact goes in once, and every app you've added has it.
- **You decide.** What it learns is listed for you to see, and a new rule for everywhere waits for your yes.

## Why not Hermes or OpenClaw?

They are personal AIs too, with a program of their own: always on, reachable from your phone, able to act for you. If you're allowed to run one and want that, pick one of them.

Friday lives in the apps your company already allows. There's no new agent to approve, and your chats go to no new company. Your company's own rules still apply, also to installing Friday.

[How Friday compares](docs/compare.md) has the details, and says when to pick something else.

## Before you install

- Friday is young. It's tested automatically on Linux and Windows, and on a Mac when GitHub has one free. The harnesses' own commands were run too, but [much of it still waits for a try](docs/contributing/testing.md) with somebody signed in.
- Learning is off unless you turn it on. Then the text of your chats goes to the model you pick, in a harness you already use, and counts toward that harness's quota.
- Your memory stays on your computer, as readable text. Passwords and keys that appear in a chat are copied along with it, unless you [turn on scrubbing](docs/privacy.md#keys-and-passwords).

`friday uninstall` takes Friday out of your harnesses and leaves your own files as they were.

## Read more

[Getting started](docs/getting-started.md) is the place to begin, and [the docs page](docs/README.md) lists the rest. To work on Friday itself, read [AGENTS.md](AGENTS.md).

Friday is free to use, change and share under the [MIT license](LICENSE).
