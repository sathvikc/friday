# Harnesses

A harness is the app an AI works in. Friday writes into each one's own global settings, never into a project's files.

```sh
friday harness                    # which ones Friday knows, and which it's in
friday harness add codex
friday harness remove codex       # your own settings there stay
friday harness show codex         # where it writes, and what works
```

## What works where

| | Instructions and memory | Skills | Subagents | Notes at the start of a chat | Past chats searchable | Background work |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Devin | ✓ | ✓ | ✓ | ✓ | terminal only | ✓ |
| GitHub Copilot | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Codex | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Claude Code | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Gemini CLI | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Antigravity | ✓ | ✓ | ✓ | see below | ✓ | in a chat |
| opencode | ✓ | ✓ | ✓ | | | in a chat |

- **Devin:** its desktop app and cloud sessions keep chats where Friday can't read them. Ask "save this conversation" there, and the AI writes it down itself.
- **Copilot** covers VS Code, the terminal and the desktop app. Notes come with your first message.
- **Codex** runs Friday's hooks once you trust them in `/hooks`.
- **Gemini CLI** no longer works with free, Pro and Ultra Google accounts, since June 18, 2026. It needs a paid API key or a Gemini Code Assist license.
- **Antigravity:** Friday was built from Google's docs and tried with its engine, not yet with the app, the editor or `agy`. People reported in August that the app and editor ran no hooks. Without them, notes about a project don't come up by themselves.
- **opencode** gets instructions, skills and subagents. The AI there is told to search and save by itself.

Background work runs the harness's terminal command. With only the app or the editor extension there are [other ways](background.md#without-a-terminal-command); "in a chat" means when you ask for it there.

How each of these is known, with versions and dates, is in [harness facts](contributing/harness-facts.md).

## What Friday writes

| Harness | Instructions | Skills |
|---|---|---|
| Devin | `~/.config/devin/AGENTS.md` (Windows: `%APPDATA%\devin\`) | `~/.agents/skills/` |
| GitHub Copilot | `~/.copilot/instructions/friday.instructions.md` | `~/.agents/skills/` |
| Codex | `~/.codex/AGENTS.md`, or `AGENTS.override.md` if you use that | `~/.agents/skills/` |
| Claude Code | `~/.claude/rules/friday.md` | `~/.claude/skills/` |
| Antigravity and Gemini CLI | `~/.gemini/GEMINI.md`, one part for both | `~/.agents/skills/` |
| opencode | `~/.config/opencode/AGENTS.md` | `~/.agents/skills/` |

Where the file is also yours, Friday keeps to the part between `friday:start` and `friday:end`. Everything it's about to change is backed up first, and uninstalling gives the file back as it was. Something written into Friday's part by you or by the harness isn't lost: it goes to `friday review`.

Friday also adds its hooks, and a small server (MCP) through which the AI can search and save. Where a company has switched that off, the AI uses the `friday` command instead.

`friday doctor --files` lists every file and folder Friday wrote outside `~/.friday`.

## One you don't have yet

Pick it anyway. Friday writes nothing and adds itself the next time you run a `friday` command after it's installed. If it is there and Friday can't find it, use `friday install <harness> --anyway`.

## Add one Friday doesn't know

```sh
friday harness add "Acme Agent"
```

This prints a prompt. Paste it into that harness, or into any AI that can run commands. It reads the harness's documentation, writes one JSON file, checks it and shows you what will be installed. No change to Friday is needed, and the file works for anyone else with that harness.

By hand it goes like this:

```sh
friday harness new acme --like claude     # start from the one it resembles most
friday harness check acme                 # what each part would do here
friday install acme --dry-run
```

The file is `~/.friday/harnesses/acme.json`:

```json
{
  "id": "acme",
  "name": "Acme Agent",
  "detect": { "paths": ["~/.acme"], "bins": ["acme"] },
  "instructions": { "mode": "block", "path": "~/.acme/RULES.md" },
  "skills": { "dir": "~/.agents/skills" },
  "capabilities": { "mcp": false, "hooks": false, "skills": true, "headless": false, "transcripts": false }
}
```

`friday harness list --json` prints the built-in ones, with every field there is. A file with the id of a built-in one replaces it, which helps when a harness moves its settings before Friday catches up. A file with a mistake is skipped, and `friday status` says what's wrong.

### When a file isn't enough

Friday reads chats that are one JSON object a line, and writes hooks the way Claude Code, Copilot and Antigravity do. For any other format, put a small script beside the file, in any language:

```json
"script": ["node", "./acme.mjs"],
"transcripts": { "format": "script" },
"hooks": { "format": "script", "file": "~/.acme/hooks.conf", "events": { "start": "session_begin" } }
```

Friday runs it with one word, and it prints the answer. It never writes anything itself. Leave out the words you don't need.

| Word | It gets | It prints |
|---|---|---|
| `chats` | nothing | one JSON line per chat: `id`, `updated`, and `started` and `folder` if known |
| `chat <id>` | nothing | one JSON line per message: `role` (`user` or `assistant`) and `text` |
| `hooks` | `text`, the hooks file, and `hooks`, each with `event`, `command`, `timeout`, `match` | the whole file, with exactly those hooks of Friday's in it |
| `event` | what the harness gave the hook | `session`, `folder`, `prompt`, `model`; nothing if it uses those names already |
| `answer` | `event` and `context` | what the harness wants back; nothing if plain text will do |

It has 20 seconds for chats, 5 for `hooks` and 3 for the last two, which run while a chat waits. If it fails, the chat goes on without Friday's notes and `friday doctor` says what went wrong. `friday harness check acme` tries it without writing anything.
