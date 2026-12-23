# How Friday words instructions per tool

The same model behaves differently in different tools because each one wraps it in its own system prompt, and loads user instructions in a different place and role. Friday renders one base template, then adjusts per tool through the harness's `overlay` and `imports`. This is the reasoning; the code is in `src/templates.ts` and `src/harnesses/builtin.ts`.

## Rules for every tool

1. **Don't fight the tool's identity.** Each system prompt opens by saying who the model is. Devin's shipped prompt (3000.16.16) starts "You are Devin, a powerful agentic AI coding assistant created by Cognition"; Copilot, Codex and Claude Code do the same. A user file saying "You are Jarvis" conflicts with it, so Friday layers the persona on top: *"The user calls you **Jarvis**: their personal AI, which they reach through several tools. Devin is one of them. Keep Devin's own abilities and rules, and take on Jarvis's personality…"*
2. **Inline the content.** Pointing a tool at a file ("read ~/.friday/SOUL.md") gets skipped: the model has to choose to spend a tool call on it, and some tools ask permission to read outside the workspace. Only Claude Code resolves imports in instruction files, so it gets `@~/.friday/SOUL.md` lines; every other tool gets the content rendered in.
3. **Short and specific.** Devin: "Rules and AGENTS should be kept as small as possible." Codex: "A short, accurate AGENTS.md is more useful than a long file full of vague rules." Copilot: keep each instruction a single, simple statement. Claude Code: target under 200 lines. Friday caps the always-loaded files (`caps` in `friday.json`) and `doctor` reports token cost per tool.
4. **Concrete triggers, not vague duties.** "When a durable fact, decision or open loop comes up: `friday remember …`" works; "maintain memory" doesn't.
5. **No instructions about plans, preambles or progress updates.** OpenAI's Codex prompting guide says to remove them because they "can cause the model to stop abruptly before the rollout is complete". None of the tools needs them.
6. **Project instructions win on code conventions; Friday wins on how to work with the user.** Said once in the base template, so the tools don't have to guess.
7. **Don't repeat what the tool already does** (security, permissions, generic coding advice). It costs tokens and adds conflicts.

## Per tool

| Tool | Where Friday's text lands | Base prompt | What Friday adds |
|---|---|---|---|
| **Devin** | `~/.config/devin/AGENTS.md`, loaded as an always-on rule (`devin rules list`) | Short and action-biased ("bias to action… persist until the task is fully handled"); no cross-session memory | Explicit triggers: recall at the start of work that touches the past, remember before finishing; apply Soul to every reply, not only code; prefer skills (Devin's docs push skills over long rules). |
| **GitHub Copilot** (VS Code, CLI, Copilot app) | `~/.copilot/instructions/friday.instructions.md`, "Personal instructions" (`copilot instruction list`) | Large; has its own memory feature | One line on the overlap: Copilot's memory stays in Copilot, so also `remember` what other tools need. Skip memory commands silently in cloud or remote sessions. `applyTo: "**"` so VS Code always attaches it. |
| **Codex** | `~/.codex/AGENTS.md` (or `AGENTS.override.md`), injected as a user-role message `# AGENTS.md instructions for …` before the prompt | Lean ("less is more"); has its own personality setting | Say the Soul is what it's here for and how it comes across, and that Codex keeps its own way of running tasks. Nothing about plans or updates. Watch the 32 KiB cap shared with project files. |
| **Claude Code** | `~/.claude/rules/friday.md` with `@~/.friday/*.md` imports | Large; per-project auto memory | Live imports, so hand edits apply without sync. One line on the overlap with auto memory. |

## What the AI is here for (0.9.0)

The end of a new SOUL.md, in Sathvik's approved words (`PURPOSE` in `src/templates.ts`):

> You're here to help the user with their work, and to understand that work better over time:
> - Let what you know about them shape every answer, without being asked.
> - Go by what they're trying to get done. If what they ask for won't get them there, say so.
> - When they say why they want something, or what they're working toward, `remember` it.

"You're here to" says what it does, not who it is, so rule 1 holds. `remember` is plain text here; "Using memory", further down in every harness's file, says what it is there: an MCP tool, or a command with its path.

Checked 2026-12-23 against each vendor's published guidance. None was run against a signed-in model.

| Models | What their guides say that matters here | Fits? |
|---|---|---|
| Claude (Opus 5 to 5.6, Sonnet 5 to 5.6, Haiku 5.5, Fable 5) | Give the intent, not only the request (Fable 5). If a better approach exists, "say so in a sentence and continue" (Opus 5). Sonnet 5 "interprets prompts literally". Haiku 5.5: blanket instructions overtrigger | Yes. "every answer" can be taken literally |
| GPT (5.5, 5.6, 6 family, in Codex and Copilot) | Leaner prompts; "Avoid unnecessary absolute rules"; say exactly when something applies; persist, and stop to ask only when the scope changes | Yes: nothing here asks it to stop or ask. "every answer" is an absolute rule |
| Gemini 3 (in Copilot) | State the goal clearly and concisely; role and essential behaviour at the start | Yes |
| SWE-1.7 (Devin; trained from Kimi K2.7) | No prompting guide. Devin's docs: rules "as small as possible" and concrete. It explores more than a task needs | Probably. Nothing published on how it follows rules |

Two risks, for the test to show:
- **It may bring up what it knows where it doesn't belong.** Benchmarks of assistants with memory find this in every model tried (OP-Bench, 2026: 26% to 61% worse than without memory), and "every answer" pushes that way. The opposite wording has a cost too: telling a model to use preferences only when relevant made it miss ones it needed by 13 to 21 points (MemSyco-Bench, 2026).
- **It may save a private or passing reason.** "I need Friday off for a hospital visit" is a why. The rule under "Using memory" says "nothing secret"; "personal data" is named only in the longer guidance, which Claude Code and Codex don't get (`lean.harnesses`). What an agent saves is in every harness's instructions for 3 days (`recent`).

It also meets a neighbour: "what they're working on" goes to `teach --as user`, "what they're working toward" to `remember`. A model may save the same sentence twice.

`node scripts/try-wording.mjs` compares a harness without and with these lines, on a signed-in Mac or Linux machine. It keeps to a folder of its own: Claude Code reads only project settings there, Codex and Copilot get another settings folder (`CODEX_HOME`, `COPILOT_HOME`), Devin `XDG_CONFIG_HOME`, checked before anything is asked. Checked with claude 2.1.357, codex 0.180.0 and copilot 1.0.129 against a fake model server: the person's own instructions were in no request. Devin wasn't run. With `--search` it compares being told to search with one wording and with three, over a hundred made-up notes. What it can't show: the MCP way of saving (it uses the terminal one), long chats, VS Code and the desktop apps, and real work, since the questions and the memory are made up.

Sources: platform.claude.com `prompting-claude-*` pages; developers.openai.com `prompt-guidance`, `prompt-guidance-gpt-5p6`, `latest-model` and the blog post on GPT-6 Astra prompts; ai.google.dev prompting strategies; docs.devin.ai rules; cognition.com/blog/swe-1-7; arxiv.org 2601.13722 (OP-Bench), 2607.01071 (MemSyco-Bench). Most were read through a page reader that returns extracts.

## Changing the wording
- Preview what a tool gets with `friday harness show <tool> --instructions`; check the cost with `friday doctor`.
- Per-tool tweaks for one machine: `~/.friday/instructions/harness/<tool>.md`.
- Owning the whole template: `friday template --eject` (you then stop getting built-in upgrades).
- Changing the built-in wording: edit `BASE_TEMPLATE` or a harness's `overlay`, update this file, and keep the tests' wording assertions in step.

## Sources
- Devin rules: https://docs.devin.ai/cli/extensibility/rules.md
- Codex AGENTS.md: https://learn.chatgpt.com/docs/agent-configuration/agents-md.md
- Codex best practices: https://learn.chatgpt.com/docs/learn/best-practices.md
- Codex prompting guide: https://developers.openai.com/cookbook/examples/gpt-5/codex_prompting_guide.md
- Copilot custom instructions tips: https://github.blog/ai-and-ml/5-tips-for-writing-better-custom-instructions-for-copilot/
- Claude Code memory: https://code.claude.com/docs/en/memory
