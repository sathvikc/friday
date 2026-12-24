# Settings and upkeep

## Settings

All settings are in one file, `~/.friday/friday.json`. Change them with the command or in the file; both do the same.

```sh
friday config                              # every setting, its value and what it does
friday config job.callsPerDay 20           # change one
friday config reset job.callsPerDay        # back to the default
friday config edit                         # open the file; it's checked and applied when you close it
```

If you change the file in another editor, run `friday sync` afterwards.

The ones people look for:

| Setting | Default | What it does |
|---|---|---|
| `job.callsPerDay` | 40 | most model calls background work makes in a day |
| `scrub` | off | take keys and passwords out of copied chats ([privacy](privacy.md#keys-and-passwords)) |
| `chats.since` | all | which chats Friday may read: all, or only those since a date |
| `capture` | full | what to save when a chat ends: its messages, one line that points to it, or nothing |
| `hooks` | on | give each chat its project's notes, and save it at the end |
| `caps.rules` | 2500 | how long `RULES.md` may get, in characters; the same for `soul`, `user` and `memory` |
| `update.check` | on | look once a day for a new version |

## More for one harness or model

Text in `~/.friday/instructions/` is added to what a harness is told:

- `instructions/harness/codex.md` for one harness
- `instructions/model/claude-opus.md` for one model, in Codex and Claude Code, which tell Friday the model. The name matches from the start, so `claude.md` covers every Claude model

`friday edit template` makes the whole text yours. You then stop getting improvements to it.

## Updating

```sh
friday update                              # the newest version
friday update --branch                     # try a branch, picked from a list
friday update --default                    # back to normal
friday --version                           # what you're running
```

If an update fails, you keep the version you had.

## Backups

Before Friday changes a harness's files it copies them. The last five copies are kept.

```sh
friday backup                              # list them
friday backup restore                      # put the newest one back
```

Your memory has its own history: `friday undo --list`.

## When something looks wrong

```sh
friday doctor                              # checks everything and says what fixes it
friday sync                                # brings every harness up to date
friday sync --dry-run                      # what that would change
```

- **Codex or Devin has chats, but Friday's hooks never ran.** `doctor` says so. In Codex, trust them in `/hooks`.
- **Background work says a harness isn't found.** It needs the harness's terminal command, or [another way to work](background.md#without-a-terminal-command). `friday agent update learning` offers what your computer has.
- **An answer ignores your rules.** Look at what that harness is told: `friday harness show codex --instructions`.

Add `--dry-run` to any command to see what it would do.

## Taking Friday out

```sh
friday uninstall                           # out of every harness; your memory stays
friday uninstall codex                     # out of one
friday uninstall --purge                   # and move ~/.friday aside too
```

Your own instructions, skills and settings in those harnesses are left as they were. The program itself is in `~/.local/share/friday`; delete that folder to remove it.
