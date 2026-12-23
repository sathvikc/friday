# Friday

One personal AI across the AI harnesses you already use: **Devin, GitHub Copilot (VS Code, CLI and app), Codex and Claude Code**, on macOS, Windows and Linux. Antigravity, Gemini CLI and opencode work too, opencode with [fewer parts](docs/contributing/how-it-works.md), and [any other can be added](docs/contributing/how-it-works.md#adding-a-harness) with one file.

A harness is the app an AI works in. Each one starts every chat knowing nothing about you. Friday gives them one memory: who you are, how you like things done, what you decided last week. Teach something in one and the others know it. Everything is plain text files in `~/.friday`, on your computer. There is no new app, no API key and no dependency to review.

It works for any role. It starts with nothing about you, and learns from what you tell it and, if you turn that on, from your chats.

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

These two work only while this repository is public. With a private one, or to read the code first, clone it yourself:

```sh
git clone https://github.com/sathvikc/friday ~/.local/share/friday
cd ~/.local/share/friday && ./install.sh      # Windows: .\install.ps1
```

Setup asks a few questions, one at a time. Each has a suggested answer and says how to change it later, and nothing is changed until you confirm at the end:

1. **Which harnesses should I work in?** One you don't have yet is added once it's there, and one that isn't on the list gets a prompt that adds it.
2. **What would you like to call me?** And a line about you.
3. **Can I copy the instructions you already gave them?**
4. **Can I search your past chats?** Only what you and the AI wrote; the copy stays on your computer.
5. **Can I learn from your chats?** Off unless you say yes. You pick the harness, model and effort, and can test them there.
6. **Can I add the `friday` command to your terminal?**

Then start a new chat in any of your harnesses and ask: "What do you know about me?" Run `friday install` again any time: it starts from your current answers.

## Everyday use

Mostly you just talk to your harnesses. They save and look up memory themselves. When you want to do it by hand:

```sh
friday status                              # what's running, what waits for you, where work stands
friday recall "flour order" "bread delivery"   # search memory and past chats; other wordings find more
friday teach "keep answers short"          # something that should always hold
friday remember "prices go up in March"    # a note, dated today
friday review                              # say yes, no or later to what Friday picked up
friday undo                                # take back the last change to your memory
```

`friday --help` lists every command, and `friday <command> --help` explains one. Any command takes `--dry-run`.

## Add, change and remove

Everything you can add takes the same words: `list`, `show`, `add`, `update` and `remove`.

```sh
friday harness add codex                   # put Friday in another harness
friday agent add "every Friday at 4, remind me to write my report"   # needs the harness from step 5
friday agent                               # what works in the background, and when it last ran
friday agent update learning               # who does background work: harness, model, effort
friday skill remove month-end              # kept aside, and `friday undo` brings it back
```

The same goes for `tool`, `server`, `topic`, `project` and `backup`.

## Settings

Everything is in one file, `~/.friday/friday.json`. Change it either way:

```sh
friday config                              # every setting, its value and what it does
friday config job.callsPerDay 20           # change one
friday config edit                         # open the file; it is checked and applied when you close it
```

Who you are, your rules and your AI's personality are text files too: `friday edit user`, `friday edit rules`, `friday edit soul`. What you write there always comes before what Friday learned.

## Updates

```sh
friday update                              # the newest version
friday update --branch                     # pick a branch to try, from a list
friday update --default                    # back to the main version
friday --version                           # what you're running
```

Friday looks for a new version once a day and tells you in the terminal. An update that fails leaves the version you had.

## Taking it out

`friday uninstall` removes Friday from your harnesses and gives their files back as they were. Your memory stays in `~/.friday`; `friday uninstall --purge` sets that aside too. `friday doctor --files` lists everything Friday wrote outside its own folder.

## More

- [How it works](docs/contributing/how-it-works.md): files, what each harness gets, hooks, background work, your own tools and agents, adding a harness Friday doesn't know.
- [Which fact goes in which file](docs/memory.md), [roadmap](docs/contributing/roadmap.md), [decisions](docs/contributing/decisions.md), [what was checked about each harness](docs/harnesses.md).

To work on Friday itself: `npm install`, `npm test`, and read [AGENTS.md](AGENTS.md) first.
