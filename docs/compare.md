# How Friday compares

Friday is a personal AI with no app of its own. It lives inside the AI apps you already use, because it was built first for people at companies, where a new AI agent often won't get approved. Anyone else can use it too. That explains most of what it does, and most of what it leaves out.

Everything here about other projects comes from their own documentation, read on December 24, 2026. They change fast, so follow the links before you decide.

## Which one fits

| You want | Look at |
|---|---|
| One AI app that remembers you and runs things on a schedule | [what it already has](#what-your-ai-app-already-has) |
| A personal AI that acts for you around the clock, also from your phone | [Hermes or OpenClaw](#hermes-and-openclaw) |
| Search by meaning through what your coding agents did | [agentmemory](#other-shared-memories) |
| The same rules in dozens of AI apps, without memory | [rulesync](#rulesync) |
| A personal AI at work, the same in every AI app you're allowed to use | Friday |

## What your AI app already has

Try this first. It's there, it's kept up by the people who make the app, and it needs no setup.

**Memory**

- **Claude Code** [writes notes for itself](https://code.claude.com/docs/en/memory), on by default. They're kept per repository, on your computer.
- **Codex** [can turn earlier chats into memories](https://learn.chatgpt.com/docs/customization/memories). This is off until you turn it on.
- **GitHub Copilot** [remembers how you like to work](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory) in all your repositories, and shares facts about a repository with the people who work in it. GitHub keeps both. A memory that isn't confirmed again expires, after 90 days by default.
- **Devin** [keeps notes about working with you](https://docs.devin.ai/product-guides/memory), on by default. The page doesn't say whether that includes its desktop app and terminal command.

**Automations.** [Claude Desktop](https://code.claude.com/docs/en/desktop-scheduled-tasks), [the ChatGPT app](https://learn.chatgpt.com/docs/automations) and [VS Code](https://code.visualstudio.com/docs/agents/run/automations) can start chats on a schedule, some of them also in the cloud with your computer off. These can use tools and change files. Friday's agents can't, so for that kind of job the app's own automation is the better choice.

**What Friday adds.** If you use one app, not much, and you may not need it. If you use two or more:

- **The same AI in each.** Tell Copilot that the report moved to Thursday, and Claude Code still expects it on Tuesday. With Friday both know, and both follow the same rules and skills.
- **One setup** instead of one for every app.
- **It moves with you.** The memory is plain text on your computer and belongs to no app. When your company switches to another one, add Friday there and it knows you.
- **You see what it learned.** It's in files you can read, and a new rule for everywhere waits for your yes.

## Hermes and OpenClaw

[Hermes](https://github.com/NousResearch/hermes-agent) and [OpenClaw](https://github.com/openclaw/openclaw) are personal AIs too, each with a program of its own. You run one on a computer or a server, give it a model, and talk to it in its app, a terminal, Slack, WhatsApp and many other places. It can use tools and act for you. Friday has no program that stays on and no chat of its own. You talk to it in the apps you have, and what it can do in a chat is what that app can do.

They're stronger where something has to be running all the time:

- **Scheduled work.** Hermes [looks for due jobs every minute](https://hermesagent.com/docs/user-guide/features/cron), sends the result to your chat app, and a job can be given tools such as a browser. Friday looks every 15 minutes, on your computer only, and its agents report or prepare but never act.
- **Reaching you.** Both answer from your phone. Friday can't.
- **Rules for a team.** In OpenClaw you can set up [roles, approvals and separated execution](https://docs.openclaw.ai/start/why-openclaw). Friday has none of that.

Both also remember you, in text files much like Friday's. Friday took the idea for its files from them.

You don't always need an API key for them: Hermes, for example, [can sign in with a ChatGPT or Copilot account](https://hermesagent.com/docs/integrations/providers). What you do need is permission to run a new agent that holds credentials and acts by itself. If you have that, pick one of these. If you don't, Friday is a personal AI you can have with the apps you've got.

## Other shared memories

Memory is one part of Friday, and several projects do that part for coding agents. Two worth a look:

- **[agentmemory](https://github.com/rohitg00/agentmemory)** runs a small server on your computer that many agents connect to, Devin, Copilot, Codex and Claude Code among them. It can search by meaning, publishes how well its search does, and takes secrets out of what it records. Friday searches by words and takes secrets out only if you [turn that on](privacy.md#keys-and-passwords).
- **[Thread Keeper](https://github.com/po4erk91/thread-keeper)** goes deeper on learning. It counts whether a skill helped, and [tests a new one on real past requests](https://github.com/po4erk91/thread-keeper/blob/main/docs/LEARNING.md) before it goes in. Friday only counts what you had to correct twice, and asks you.

Friday's difference is plainness. Its memory is text files instead of a database, no server has to run, and it isn't only for code: it also carries who you are and how you want things done, for any kind of work.

## rulesync

[rulesync](https://github.com/dyoshikawa/rulesync) writes one set of rules, skills and settings into more than 70 AI tools. Friday comes with 7 and lets you [add your own](harnesses.md#add-one-friday-doesnt-know). rulesync has no memory of what you do. If you only want the same rules everywhere, for yourself or in a team's repository, it's the better choice.

## Why it's built this way

Each choice follows from working inside what a company already allows, and each has a price.

| Choice | Why | What it costs |
|---|---|---|
| It lives inside AI apps you already have | no new agent to approve, no API key, and your chats go to no new company | it can only do what those apps let it do |
| Your own app's model does the learning | your company has already allowed it | it uses your quota, and the text of your chats goes to that model |
| Nothing runs all day | a company computer's own scheduler is enough | no exact minute, no messages to your phone |
| Memory is a folder of text | you can read, change and undo all of it | so can anyone who gets into your user account |
| It needs nothing but Node and git | there's little to review | no search by meaning. Your AI is asked to try three wordings instead |
| New rules wait for your yes, and agents never act | it runs under your name at work | you answer a question now and then |

Your company's rules still apply. Friday is a program you install, and it changes the settings of your AI apps. If you need permission for that, ask first. [Privacy](privacy.md) says exactly what stays on your computer and what doesn't.

## What it doesn't have

- **A long record.** It's new. Its tests run by themselves, but [much of it still waits for a try](contributing/testing.md) in apps with somebody signed in.
- **Anything for administrators:** no single sign-on, no central control, no audit log. It's for one person.
- **A way to share memory** between your computers or with a team.
- **A phone app, or a window of its own.**
- **Hands of its own.** Its background agents report and prepare. They never send or change anything.
