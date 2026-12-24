# Memory

Everything Friday remembers is text in `~/.friday`. You can open any file, change a line or delete it. This page says what goes where and how it reaches your harnesses.

## Saving something

Say it in a chat, in your own words, or type the command. Both do the same.

| You want to keep | Say | Or type |
|---|---|---|
| something that happened or was decided | "Remember that prices go up in March" | `friday remember "prices go up in March"` |
| a fact about you | "I lead the support team" | `friday teach "I lead the support team"` |
| a rule for how to work | "From now on, keep answers short" | `friday teach "keep answers short"` |
| a rule for one project only | "In this project, dates are day first" | `friday teach --project "dates are day first"` |
| a rule for one subject only | "In emails, sign with my first name" | `friday teach --topic email "sign with my first name"` |
| steps you repeat | "Keep this as a skill" | [skills](skills-and-tools.md#skills) |

Your AI also saves things without being asked, when something is decided, a cause is found or work is left open.

Every note carries the day, the harness and the project it came from:

```
- 10:05 [copilot · price-list] Prices go up 4% on March 1, agreed with Sam
```

## Finding it again

Ask in a chat, or search from the terminal:

<img src="images/recall.svg" width="780" alt="friday recall with three wordings finds two notes, each with its day, harness and project.">

Friday matches words, not meaning. "Price increase" won't find a note that says "new rates", so give it two or three wordings at once. Your AI is told to do that by itself. When a note is saved it also gets a few other words to be found by (`--also "rates, increase"`).

When the notes have no answer, `recall` looks through your past chats. `--deep` looks there every time.

## What each chat starts with

A new chat gets a little of the memory, not all of it, because every word costs room in the conversation:

1. **Always:** who your AI is, who you are, your rules, a few lasting facts, and the notes of the last three days.
2. **In a project:** your rules for that project, where work stood last time, open work, and facts that three chats have confirmed. A project is a git repository, or else the folder you work in.
3. **When you name a topic:** that topic's rules and notes. In Copilot this works for the first message of a chat only.
4. **With your first message:** up to three older notes that clearly match it. `friday config context.firstMessage off` stops this.

Everything else stays in the files until someone searches. See exactly what a harness is told with `friday harness show codex --instructions`.

When rules differ, the narrower one wins: project before topic before everywhere. A shared project's own conventions come before all of yours.

## The files

These four go into every chat, so each has a size limit:

| File | What it holds | Who writes it |
|---|---|---|
| `SOUL.md` | who your AI is: its name, how it talks, what it's here for | you, with `friday edit soul` |
| `USER.md` | who you are | you, `friday teach` |
| `RULES.md` | how it should work | you, `friday teach`, and proposals you said yes to |
| `MEMORY.md` | the few facts nearly every chat needs | you |

With [learning](background.md#learning-from-your-chats) on, SOUL, USER and MEMORY get a second part, "Learned from your chats". Your own lines always win over that part. Edit a learned line and it becomes yours; delete one and it isn't learned again.

The rest is only read when it's needed:

| In `~/.friday` | What it holds |
|---|---|
| `memory/journal/` | notes, one file a day |
| `memory/projects/` | one file per project: summary, your rules, learned facts, commands that keep coming back |
| `memory/topics/` | one file per topic, with the words that bring it in |
| `memory/sessions/` | your chats as plain conversation, without tool calls or command output |
| `memory/corrections.md` | what you corrected, and in how many chats |
| `memory/activity/` | what happened in the systems you follow, if [you set that up](background.md#a-log-of-what-happened) |
| `memory/imports/` | the instructions your harnesses had before Friday |
| `inbox/` | what waits for you or for the next chat |
| `skills/`, `tools/`, `agents/`, `hooks/`, `programs/` | [things you or your AI made](skills-and-tools.md) |
| `archived/` | skills, tools, topics and the like that you removed or that nobody used |

Folders appear when something is first saved in them.

## Saying yes or no

A rule Friday picked up from your chats doesn't count until you agree. `friday review` asks about each one, and about everything else that waits: drafts, ideas and what your agents found.

<img src="images/review.svg" width="720" alt="friday review shows a rule and the words it came from. The person is typing 'only for the price list' after Yes.">

You can type on Yes or No. "Only for the price list" keeps the rule for that project, and a reason after No is remembered, so the rule isn't suggested again. The harness you picked for background work reads what you typed. A plain yes or no needs no AI.

## Changing or removing something

```sh
friday edit rules          # open a file: soul, user, rules or memory
friday forget "march"      # show what matches; add --yes to remove it
friday undo                # take back the last change
friday undo --list         # what changed, newest first
friday topic               # your topics; also show, add, update, remove
friday project             # your projects; also show, update, remove
```

After editing a file by hand, run `friday sync` so every harness gets it. `~/.friday` is a git repository, so older versions of everything stay in its history, also of what you removed.
