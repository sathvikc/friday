# How Friday words instructions per tool

The same model behaves differently in different tools because each one wraps it in its own system prompt, and loads user instructions in a different place and role. Friday renders one base template, then adjusts per tool through the adapter's `overlay` and `imports`. This is the reasoning; the code is in `src/templates.ts` and `src/adapters/builtin.ts`.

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
| **Codex** | `~/.codex/AGENTS.md` (or `AGENTS.override.md`), injected as a user-role message `# AGENTS.md instructions for …` before the prompt | Lean ("less is more"); has its own personality setting | Scope the Soul to tone so it doesn't fight Codex's working style. Nothing about plans or updates. Watch the 32 KiB cap shared with project files. |
| **Claude Code** | `~/.claude/rules/friday.md` with `@~/.friday/*.md` imports | Large; per-project auto memory | Live imports, so hand edits apply without sync. One line on the overlap with auto memory. |

## Changing the wording
- Preview what a tool gets with `friday harness show <tool> --instructions`; check the cost with `friday doctor`.
- Per-tool tweaks for one machine: `~/.friday/instructions/harness/<tool>.md`.
- Owning the whole template: `friday template --eject` (you then stop getting built-in upgrades).
- Changing the built-in wording: edit `BASE_TEMPLATE` or an adapter's `overlay`, update this file, and keep the tests' wording assertions in step.

## Sources
- Devin rules: https://docs.devin.ai/cli/extensibility/rules.md
- Codex AGENTS.md: https://learn.chatgpt.com/docs/agent-configuration/agents-md.md
- Codex best practices: https://learn.chatgpt.com/docs/learn/best-practices.md
- Codex prompting guide: https://developers.openai.com/cookbook/examples/gpt-5/codex_prompting_guide.md
- Copilot custom instructions tips: https://github.blog/ai-and-ml/5-tips-for-writing-better-custom-instructions-for-copilot/
- Claude Code memory: https://code.claude.com/docs/en/memory
