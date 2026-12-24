# Friday

Tell one AI app something once, and the others know it too.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/idea-dark.svg">
  <img src="docs/images/idea-light.svg" width="880" alt="On Monday you tell Copilot that the report goes to Sam on Thursdays now. Friday saves it in a text file on your computer. On Wednesday you ask Claude Code when the report is due, and it knows.">
</picture>

Copilot, Codex, Claude Code and Devin start every chat knowing nothing about you. Friday gives them one memory: who you are, how you like things done, what you decided last week. The memory is a folder of text files on your computer, which you can read, edit and take back.

There is no new app to open and no API key. Friday works inside the AI apps you already have. It calls them harnesses, and it knows these:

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

## What else it can do

**Learn from your chats.** Turn it on, and Friday reads your finished chats and keeps what matters. What it learns about you goes straight in. A new rule waits until you say yes. [Background work](docs/background.md)

**Work while you're away.** `friday agent add "every Thursday at 4, remind me to write the report"` makes an agent. Agents report and prepare. They never send or change anything. [Agents of your own](docs/background.md#agents-of-your-own)

**Keep your skills and scripts in one place.** Write down once how you close the month, and every harness can follow it. [Skills, tools and the rest](docs/skills-and-tools.md)

## Before you install

- Friday is young. It's tested automatically on Linux and Windows, and on a Mac when GitHub has one free. The harnesses' own commands were run too, but [much of it still waits for a try](docs/contributing/testing.md) with somebody signed in.
- Learning is off unless you turn it on. Then the text of your chats goes to the model you pick, in a harness you already use, and counts toward that harness's quota.
- Your memory stays on your computer, as readable text. Passwords and keys that appear in a chat are copied along with it, unless you [turn on scrubbing](docs/privacy.md#keys-and-passwords).
- If you only use one AI app and its own memory is enough for you, you don't need this.

`friday uninstall` takes Friday out of your harnesses and leaves your own files as they were.

## Read more

[Getting started](docs/getting-started.md) is the place to begin, and [the docs page](docs/README.md) lists the rest. To work on Friday itself, read [AGENTS.md](AGENTS.md).
