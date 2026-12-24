# Privacy

## What Friday keeps

Everything is in `~/.friday`, on your computer, as text you can read. On macOS and Linux only your user account can open it.

That includes your past chats, if you said yes to searching them: what you wrote and what the AI answered, without tool calls or command output. Friday keeps them after the harness has deleted its own copy.

`~/.friday` is a git repository, so `friday undo` works. It also means that something you delete stays in the history. There is no command to clear it from there yet.

## What leaves your computer

Friday has no server, no account and no usage tracking. These things do go out:

- **Your memory, to the harnesses you use.** What a chat starts with, and what your AI looks up, becomes part of that chat. The company behind the harness sees it like anything else you type there.
- **Your chats, to the model you pick,** if you turn on [learning](background.md#learning-from-your-chats). It is a model in a harness you already use, under your own sign-in. When you [catch up in a chat](background.md#without-a-terminal-command), parts of your older chats go into that chat.
- **A look for updates,** once a day at most, at GitHub. `friday config update.check off` stops it.
- **Whatever your own tools, agents and servers do.** They run as you.

Friday never writes to a project's files, so your notes don't end up in a shared repository.

## Keys and passwords

Copied chats are word for word. If you pasted a password into a chat, it's in the copy too.

```sh
friday config scrub on
```

This replaces keys, tokens and passwords with `[redacted]` marks, also in chats copied earlier. It knows common formats and will miss some. Versions already in the git history keep them, so turn it on before you push `~/.friday` anywhere.

Keep the tokens for your tools in `~/.friday/.env`. Git ignores that file, and your AI isn't shown it.

## Leaving things out

```sh
friday config chats.since 2026-12-22       # read only chats from this day on
friday agent off learning                  # stop learning; what it learned stays
```

Delete a file in `memory/sessions/` and that chat isn't copied again.

For a company review: Friday has no runtime dependencies (see `package.json`), starts no server that listens, and `friday doctor --files` lists all it has written outside its own folder.
