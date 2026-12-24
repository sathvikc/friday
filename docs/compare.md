# How Friday compares

Friday was built first for people at companies where a new AI agent won't get approved. Anyone else can use it too. That one fact explains most of what it does, and most of what it leaves out.

Everything here about other projects comes from their own documentation, read on December 24, 2026. They change fast, so follow the links before you decide.

## Which one fits

| You want | Look at |
|---|---|
| One AI app to remember you | [the memory it already has](#the-memory-your-ai-app-already-has) |
| An assistant that acts for you around the clock, also from your phone | [Hermes or OpenClaw](#hermes-and-openclaw) |
| Search by meaning through what your coding agents did | [agentmemory](#other-shared-memories) |
| The same rules in dozens of AI apps, without memory | [rulesync](#rulesync) |
| The AI apps you're allowed to use at work to share one memory you can read | Friday |

## The memory your AI app already has

Try this first. It's there, it's kept up by the people who make the app, and it needs no setup.

- **Claude Code** [writes notes for itself](https://code.claude.com/docs/en/memory), on by default. They're kept per repository, on your computer.
- **Codex** [can turn earlier chats into memories](https://learn.chatgpt.com/docs/customization/memories). This is off until you turn it on.
- **GitHub Copilot** [remembers how you like to work](https://docs.github.com/en/copilot/concepts/prompting-and-context/copilot-memory) in all your repositories, and shares facts about a repository with the people who work in it. GitHub keeps both. A memory that isn't confirmed again expires, after 90 days by default.
- **Devin** [keeps notes about working with you](https://docs.devin.ai/product-guides/memory), on by default. The page doesn't say whether that includes its desktop app and terminal command.

Each works only in its own app. Tell Copilot that the report moved to Thursday, and Claude Code still expects it on Tuesday. If you use one app, that doesn't matter and you don't need this project. If you use two or more, that gap is what Friday is for.

## Hermes and OpenClaw

[Hermes](https://github.com/NousResearch/hermes-agent) and [OpenClaw](https://github.com/openclaw/openclaw) are agents in their own right. You run one on a computer or a server, give it a model, and talk to it in its app, a terminal, Slack, WhatsApp and many other places. It can use tools and act for you. Friday isn't an agent. It has no chat of its own and adds memory to the ones you have.

They're stronger where something has to be running all the time:

- **Scheduled work.** Hermes [looks for due jobs every minute](https://hermesagent.com/docs/user-guide/features/cron), sends the result to your chat app, and a job can be given tools such as a browser. Friday looks every 15 minutes, on your computer only, and its agents report or prepare but never act.
- **Reaching you.** Both answer from your phone. Friday can't.
- **Rules for a team.** In OpenClaw you can set up [roles, approvals and separated execution](https://docs.openclaw.ai/start/why-openclaw). Friday has none of that.

Both also remember you, in text files much like Friday's. Friday took the idea for its files from them.

You don't always need an API key for them: Hermes, for example, [can sign in with a ChatGPT or Copilot account](https://hermesagent.com/docs/integrations/providers). What you do need is permission to run a new agent that holds credentials and acts by itself. If you have that, pick one of these. If you don't, Friday works with what you've got.

## Other shared memories

Several projects give coding agents one memory, as Friday does. Two worth a look:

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
