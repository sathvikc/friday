# Wording

The same model behaves differently in each harness, because each wraps it in its own prompt and loads the user's instructions in its own place. Friday has one template and adds a few lines per harness (`overlay`). The texts are in `src/install/templates.ts` and `src/harnesses/builtin.ts`.

## Rules

1. **Never "You are X".** Each harness's prompt already says who the model is ("You are Devin, a powerful agentic AI coding assistant"). A second identity fights it, so Friday lays the person's AI on top: "The user calls you Jarvis: their personal AI, which they reach through several harnesses. Devin is one of them. Keep Devin's own abilities and rules."
2. **Put the content in.** A pointer to a file gets skipped, and some harnesses ask before reading outside the project. Only Claude Code resolves imports.
3. **Short and specific.** Every vendor says so: Devin "as small as possible", Codex "a short, accurate AGENTS.md", Copilot one simple statement each, Claude Code under 200 lines.
4. **Say when, not only what.** "When a decision is made: `friday remember …`" works. "Maintain memory" doesn't.
5. **Nothing about plans, preambles or progress reports.** OpenAI's guide says such lines can make Codex stop early. No harness needs them.
6. **The project's rules win for the work in it; the user's fill the gaps.** Said once, so nothing has to guess.
7. **Don't repeat what the harness does:** security, permissions, general coding advice.

## Per harness

| Harness | How the text arrives | What Friday adds |
|---|---|---|
| Devin | an always-on rule; its own prompt is short and eager to act | when to search and when to save, spelled out; the soul applies to every reply, not only code; prefer skills |
| Copilot | personal instructions; it has a memory of its own | that memory stays in Copilot, so also `remember` what others need; skip memory commands silently in cloud chats; `applyTo: "**"`, so VS Code always attaches it |
| Codex | a user message before the prompt; it has a personality setting | the soul is what the AI is for and how it comes across, and Codex keeps its own way of running tasks. All instructions together stop at 32 KB |
| Claude Code | a rules file with imports; it has memory per project | one line on how the two memories overlap |

## What the AI is here for

The last lines of a new SOUL.md, approved by Sathvik (`PURPOSE` in `src/install/templates.ts`):

> You're here to help the user with their work, and to understand that work better over time:
> - Let what you know about them shape every answer, without being asked.
> - Go by what they're trying to get done. If what they ask for won't get them there, say so.
> - When they say why they want something, or what they're working toward, `remember` it.

"You're here to" says what it does, not who it is, so rule 1 holds.

Checked against each vendor's published advice on December 23, 2026. Nothing was run with a signed-in model.

| Models | What their guides say | Does it fit? |
|---|---|---|
| Claude | Give the intent, not only the request (Fable 5). Say so when there's a better way (Opus 5). Sonnet 5 takes prompts literally; Haiku 5.5 overdoes blanket instructions | Yes, but "every answer" may be taken literally |
| GPT | Leaner prompts, no needless absolute rules, stop to ask only when the scope changes | Yes, though "every answer" is an absolute rule |
| Gemini 3 | State the goal clearly; role and behavior first | Yes |
| SWE-1.7, in Devin | No guide. Devin asks for small, concrete rules | Probably |

Two risks to watch for:

- **It brings up what it knows where it doesn't belong.** Every model with a memory did in OP-Bench (2026), 26% to 61% worse than without. The careful wording costs too: told to use preferences only when relevant, models missed ones they needed by 13 to 21 points (MemSyco-Bench, 2026).
- **It saves a private reason.** "I need Friday off for a hospital visit" is a why. "Nothing secret" is in every harness's text, "personal data" only in the longer one.

Also, "what they're working on" goes to `teach` and "what they're working toward" to `remember`, so a model may save one sentence twice.

`node scripts/try-wording.mjs` compares a signed-in harness with and without these lines, on Mac or Linux, in a folder of its own. With `--search` it compares searching with one wording and with three. It can't show saving through MCP, long chats, VS Code, the desktop apps, or real work, since its questions are made up.

## Changing it

- See what a harness gets: `friday harness show <name> --instructions`. What it costs: `friday doctor`.
- For one computer: `~/.friday/instructions/harness/<name>.md`, or the whole template with `friday edit template`.
- For everyone: edit `BASE_TEMPLATE` or an `overlay`, then this page, and the tests that check the wording.

## Sources

- Devin rules: https://docs.devin.ai/cli/extensibility/rules.md
- Codex AGENTS.md: https://learn.chatgpt.com/docs/agent-configuration/agents-md.md
- Codex best practices: https://learn.chatgpt.com/docs/learn/best-practices.md
- Codex prompting guide: https://developers.openai.com/cookbook/examples/gpt-5/codex_prompting_guide.md
- Copilot instructions: https://github.blog/ai-and-ml/5-tips-for-writing-better-custom-instructions-for-copilot/
- Claude Code memory: https://code.claude.com/docs/en/memory
- For the purpose lines: the `prompting-claude-*` pages on platform.claude.com; `prompt-guidance`, `prompt-guidance-gpt-5p6` and `latest-model` on developers.openai.com and its post on GPT-6 Astra prompts; Gemini's prompting strategies on ai.google.dev; docs.devin.ai on rules; cognition.com/blog/swe-1-7; arXiv 2601.13722 (OP-Bench) and 2607.01071 (MemSyco-Bench). Most were read as extracts.
