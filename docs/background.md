# Background work

Friday can work when you don't: learn from your finished chats, and run agents you asked for. All of it is off until you turn it on, apart from a weekly tidy that starts once background work runs.

<img src="images/agents.svg" width="780" alt="friday agent lists four agents: learning, tidy, late-orders and weekly-report, with when each runs and when it last ran.">

## Learning from your chats

```sh
friday agent on learning
```

You pick a harness and a model, and can test them on the spot. From then on that model reads chats you've finished and writes down what matters:

- facts about you and lasting facts, in the "Learned" part of your files
- decisions and causes, as notes
- where each project stands, and what was left open, for the next chat there
- facts about a project. These wait until three chats agree, and are fixed or dropped when a later chat shows they changed
- a rule you stated for one project or topic, saved there
- a rule for everywhere, which waits for [your yes](memory.md#saying-yes-or-no)

If you correct the AI on the same thing in two chats, that becomes a proposed rule too.

It uses that harness's own command and your own sign-in. The text of those chats goes to the model you picked, the same as when you chat there, and it counts toward your quota. At most 3 calls a round and 40 a day (`friday config job.callsPerDay 20` changes that). Chats in which you hardly typed are skipped. Older chats are read too if you say so, 90 days back unless you choose otherwise, spread over days.

The model is only asked to read and answer, so Friday takes its tools away as far as the harness allows. That way something written in an old chat can't talk it into doing things:

- **Claude Code and Copilot:** it gets no tools.
- **Codex:** no shell, no web and none of Friday's tools. Other MCP servers you added yourself still load.
- **Gemini CLI:** it can still read files and search the web.
- **Devin:** it runs no commands. What else it's offered there hasn't been checked.

If your company manages Claude Code's MCP servers, learning through it needs Claude Code 2.1.169 or newer.

### Who does it

```sh
friday agent update learning                                  # asks for harness, model and effort
friday agent update learning --with claude/haiku/low          # or say it in one line
friday agent update learning --with copilot codex --take-turns
friday harness models                                         # the names each harness takes
friday agent test                                             # ask each one to say hello
```

With more than one, the next steps in when the first fails or is out of quota. With `--take-turns` they share the work.

A small, cheap model is enough.

### Without a terminal command

Friday starts the harness by its terminal command, like `claude` or `codex`. You may have only the app or the editor extension. Then setup asks how to go on, and shows only what fits your harness and computer:

- **Use the one inside the app.** Some apps carry the command with them. It works with the app closed. If your company set the computer up, it may have left the command out of the terminal on purpose, so Friday uses this one only if you say yes.
- **On the app's own schedule.** Claude Desktop, the ChatGPT app and VS Code can start a chat by themselves every hour while they're open. Friday gives you one message to paste there. Run the task once and choose "always allow" when it asks about Friday.
- **Only when you ask, in a chat.** Say "catch up with Friday" in any harness. The AI there does up to three waiting jobs, tells you what's left and asks whether to go on. When this is the only way, your AI offers it once a day, and never starts by itself.
- **Install the command.** Friday shows how, and goes on once it's there.

To pick one without questions:

```sh
friday agent update learning --with codex/schedule
friday agent update learning --with devin/chat
```

In a chat, the model you're using there does the work, on that chat's quota. Friday still picks the jobs, checks the answers and saves them. `friday status` shows what waits, and says so if an app's schedule has stopped.

Friday doesn't learn from a catch-up or copy it. It leaves out everything from the message that asked for it to your next one. The rest of that chat counts as usual.

These ways are new in 0.11 and haven't been tried in the signed-in apps yet.

## Agents of your own

Describe it in a sentence:

```sh
friday agent add "every Thursday at 4, remind me to write the weekly report"
friday agent on weekly-report
```

The harness you picked writes the agent, you see it, and it stays off until you turn it on. An agent made this way can only use scripts you already have. If Friday has no terminal command to write it with, it gives you a message to paste into a chat instead.

For one that has to look something up, such as late orders or requests that wait for approval, ask in a chat: "make an agent that tells me each morning which orders are late". Your AI writes the small script it needs and shows you.

What an agent finds comes up in your next chat and in `friday review`. It can also prepare something, like a first reply to each new request, and leave it in `inbox/prep/`. It's made to report and prepare, not to send or change anything for you.

An agent is one file in `~/.friday/programs/`:

```
---
enabled: true
every: 4h
days: mon-fri
tool: late-orders
then: prepare
---
Write a short message to the supplier that asks for the new date.
```

| Line | What it does |
|---|---|
| `every: 4h` | how often: minutes, hours or days. `every: once` runs a single time |
| `at: 8:30, 17:00` | at a time of day instead, or once: `at: 2027-01-05 9:00` |
| `after: other-agent` | when another agent has finished |
| `hours: 9-18`, `days: mon-fri` | only then |
| `tool: name` or `command: ["..."]` | the check: a script that prints one line per finding. Without one, the agent's text itself is the task |
| `then: digest` or `then: prepare` | report it, or also have a model prepare something for each finding |
| `remind: 24` | hours before an open finding comes up again |

The check costs nothing, because no model runs it. When it no longer finds something, that item is ticked off as solved. After three failures in a row, your next chat says so.

`friday agent show <name>`, `update`, `remove`, `on`, `off` and `run` do what they say.

## When it runs

There is no program running all day. Your computer's own scheduler starts a round every 15 minutes, and so does opening a chat. An app's schedule and a catch-up keep [their own time](#without-a-terminal-command). A round with nothing to do takes about a tenth of a second.

- While the computer sleeps, nothing runs. An agent that missed its time runs once later the same day.
- After a restart it goes on by itself once you sign in.
- On Windows a window may flash for a moment.
- On Linux it stops when you sign out, unless your account may keep running (`loginctl enable-linger`).

`friday status` tells you if the scheduler has it switched off, and `friday sync` turns it back on.

## The weekly tidy

Once a week, when you haven't chatted for two hours, Friday looks at the skills, scripts and topics your AI has made. Those unused for 60 days are named in `friday review`; after 120 days they move to `archived/`. If two skills teach the same thing, one model call merges them. Nothing is deleted.

`friday curator restore <name>` brings one back, and `friday curator pin <name>` keeps one for good. `friday agent off tidy` stops it.

## A log of what happened

If you have [a script](skills-and-tools.md#tools) that lists what's going on in a system you use, Friday can run it regularly and write a dated line for each change. Then "what did I finish last week?" has an answer. Add the script to `activity.sources` with `friday config edit`:

```json
"activity": { "sources": [{ "id": "orders", "tool": "my-orders" }] }
```

`friday agent show activity` prints the log.
