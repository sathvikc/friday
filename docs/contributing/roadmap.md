# Roadmap

What's next, then what's done. Each item has a number that never changes, so commits and issues can name it (`R3`). When you finish one, move it to Done, add what was decided to [decisions](decisions.md) and what was found out about a harness to [harness facts](harness-facts.md).

Two ideas set the order. Saving should be exact and happen by itself, finding should be cheap, and the agent should do as little bookkeeping as possible. And whatever code can do from files on the computer, code does, not a model.

The core has four pieces: memory, 24/7, browser use and computer use. The first three are there.

## Next

- **R34. Computer use in every harness.** Find an MCP server that controls the desktop on Mac and Windows and that a company would approve. Try it in all harnesses, then make it ready made, like `browser`.
- **R35. Agents that use abilities.** Background work runs with tools off, so an agent can't use the browser or a company's server. Decide per harness how to allow only named servers, read-only, and let an agent ask for them (`servers: [browser]`).
- **R3. Try it in signed-in harnesses.** The list is in [testing](testing.md). The questions that matter most: do agents search and save by themselves, do MCP servers run outside the sandbox, and does the Copilot app read `~/.copilot/instructions`?
- **R12. `friday test`.** One short unattended chat per harness: does it know its name, a rule and a recent note, and does it search? Then a change in wording can be checked. R39 and R19 wait for this.
- **R24. `friday purge`.** Rewrite the history of `~/.friday` without the lines and chats that were forgotten. Notes should also record which chat they came from, so forgetting a chat can forget what was learned from it.
- **R32. Protect `.env` and tool secrets.** Owner-only file mode, kept out of git even if the ignore line goes, and its values hidden from everything Friday writes and from what a tool prints.

## Later

- **R1. Save the exact chat in every harness.** Works in Claude Code, Codex, Copilot's terminal and Antigravity. Open: the variable that holds Devin's session id, and why `copilot -p` refused the command.
- **R7. Don't ask permission for `friday`.** Add the command and the MCP tools to each harness's allowed list, marked and removable.
- **R9. `friday reflect`.** Propose changes to MEMORY and topics, find rules that contradict each other, and name notes nobody ever searched for. Shows a diff and changes nothing without a yes.
- **R10. Narrow a search:** `--project`, `--harness`, a bonus for exact phrases, and a limit on what an agent gets back.
- **R11. A daily digest** and a short brief per project from its many notes.
- **R13. MCP where the harness's command is missing,** by writing its documented settings file.
- **R15. Several computers.** Push `~/.friday` to a private place of the user's choice. Off by default.
- **R16. Windows: find the calling harness from processes,** if variables turn out too coarse.
- **R18. One line when Friday did something,** like `Friday: remembered "the pool is 50"`. Only on real events. Watch Codex, whose guide warns against asking for status lines.
- **R19. How memory reaches each harness.** In the file (now), imported (Claude Code), or one file per memory file in a folder. Choose from measurements (R12), not guesses.
- **R20, what's left:** agents that start on an event, and a list of things one must never do.
- **R22, what's left:** a limit on open ideas.
- **R23. Learn from all old chats at once.** Count them first, then read them with a pass for how each project's work is done. Notes older than 90 days start as "maybe out of date".
- **R27. Safer saving.** Refuse exact duplicates, look for planted instructions in what agents save, and answer a full file with its entries so the agent can tidy.
- **R29. Goals that outlive a chat,** with a tool that says whether they're met.
- **R31, what's left:** `friday tool test`.
- **R40. What each harness's hooks can do,** and whether one can carry text for a model reliably. A change of model in the middle of a chat is out of scope.
- **R41. Share skills, rules and tools in a team from a git repository,** pinned and removable. "Leave it for now" (Sathvik, Dec 15).
- **R43. Notice going in circles.** Optional and off by default. After the same command fails the same way three times, the agent gets one note with what it tried. Costs a process per action, so measure first.
- **R46. Move a running command to the background and look at it later,** for the agent or the person. "Add this to backlog.. no need to implement it yet" (Sathvik, Dec 22).
- **R50. Ask another harness for a second opinion.** `friday ask codex "is this plan sound?"` from any chat, only when the person asks, one call each time. It sees only the text it's given and has no tools, so it can't ask anyone in turn. Its answer comes back as an opinion, not as instructions.

## Done

| | What | When |
|---|---|---|
| R2 | Read Devin's terminal chats from its database | |
| R4, R5 | Save a chat when it ends and before it's shortened | |
| R6 | A chat starts with its project's notes and open work | |
| R8 | Copy the instructions and memories harnesses already have | |
| R14 | `friday update`, with a notice of new versions | Dec 22 |
| R17 | `~/.friday` is private to its owner | |
| R20 | Agents of the user's own, on a schedule or once | Dec 14 |
| R21 | The activity log, without a model | Dec 14 |
| R22 | Suggestions that wait for a yes | Dec 15 |
| R26 | Read VS Code's Copilot chats | |
| R28 | The weekly tidy | Dec 15 |
| R30 | Missed hours come back once, a switched-off scheduler is noticed, an agent that keeps failing says so once, an agent can follow another | Dec 22 and 23 |
| R31 | Tools for any system, drafted in the background | Dec 14 |
| R33 | Browser use in every harness | Dec 15 |
| R36 | Subagents and hooks in every harness | Dec 15 |
| R37 | Facts wait until three chats agree | Dec 15 |
| R38 | Repeated commands are counted | Dec 15 |
| R39 | Short instructions for Claude Code and Codex | Dec 15 |
| R42 | Add a harness by asking | Dec 15 |
| R44 | Chats read oldest first, projects known by their remote | Dec 15 |
| R45 | Memory by scope, and `friday status` | Dec 16 |
| R47 | The rivals' best ideas: several wordings, counted corrections, times of day | Dec 23 |
| R48 | A harness of your own with one file, and Antigravity | Dec 23 |
| R49 | Background work without a command: the one inside an app, the app's schedule, or a catch-up in a chat | Dec 24 |

R25, memory per app in a monorepo, was dropped on Dec 23: `friday teach --project` does it.
