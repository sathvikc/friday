# Getting started

About ten minutes, from nothing to an AI that remembers.

## 1. Install

You need [git](https://git-scm.com/downloads) and [Node.js 22 or newer](https://nodejs.org/en/download). Then paste one line into a terminal:

```sh
# macOS and Linux
curl -fsSL https://raw.githubusercontent.com/sathvikc/friday/main/install.sh | bash
```

```powershell
# Windows, in PowerShell
irm https://raw.githubusercontent.com/sathvikc/friday/main/install.ps1 | iex
```

To read the code first, clone it and start the same installer yourself. That is also the way when the repository is private.

```sh
git clone https://github.com/sathvikc/friday ~/.local/share/friday
cd ~/.local/share/friday && ./install.sh      # Windows: .\install.ps1
```

## 2. Answer a few questions

<img src="images/setup.svg" width="780" alt="Setup in a terminal, played as a short film: six questions, a summary to confirm, then what was added to each harness.">

1. **Which harnesses should I work in?** A harness is an AI app, like Copilot or Codex. The ones on your computer are already picked. If you pick one you don't have yet, Friday joins it later, once it's there. If yours isn't listed, you get a prompt that adds it.
2. **What would you like to call me?** And a line about you, if you like.
3. **Can I copy the instructions you already gave them?** What you wrote for one harness then works in all.
4. **Can I search your past chats?** Friday copies what you and the AI wrote, and nothing leaves your computer.
5. **Can I learn from your chats?** The suggested answer is not now. [Background work](background.md) says what a yes does.
6. **Can I add the `friday` command to your terminal?** So you can type `friday` anywhere. On Windows, setup ends with the command that does this instead.

You see a summary and can change any answer before you confirm. Until then nothing is written. To change something later, run `friday install` again: it starts from your answers.

In Codex there is one more step. It runs new hooks only after you approve them, so open Codex, type `/hooks` and trust Friday's.

## 3. Try it

Open a **new** chat in one of your harnesses. Chats that were already open don't know Friday yet.

> What do you know about me?

It should answer with the line you gave in setup. Now tell it something:

> Remember that the report goes to Sam on Thursdays, not Fridays.

Open a new chat in another harness:

> When is the report due?

If it knows, everything works. In a terminal, `friday recall report Sam` shows the note itself.

## 4. Teach it how you work

> From now on, keep answers short and say what you're not sure of.

That becomes a rule in every harness. `friday edit rules` opens the list, and `friday undo` takes back the last change.

## 5. Look now and then

`friday status` shows what runs in the background, what waits for your answer and where your projects stand.

<img src="images/status.svg" width="720" alt="friday status: learning is on, two agents run, two rules and one finding wait for an answer, and the price-list project shows where work stood.">

## If it doesn't work

- **The AI knows nothing about you.** Was the chat new? Then run `friday doctor`. It checks every harness and names what's wrong and what fixes it.
- **`friday` isn't found.** Open a new terminal. If that doesn't help, start it by its full path, `~/.local/bin/friday install` (Windows: `%LOCALAPPDATA%\friday\bin\friday.cmd install`). Setup then helps you add it.
- **Another program is called friday.** Setup says so and leaves it alone. It shows the full path that starts this one.

Next: [what it remembers, and where](memory.md).
