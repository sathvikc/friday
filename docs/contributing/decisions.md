# Decisions

What was decided, when, and why, so nobody undoes something without knowing the reason. Days are in 2026. Sathvik's own words are in quotes. When a decision changed, the entry says what it was before.

Add yours when you decide something another person might undo: under its subject, the decision first, then the reason in a sentence or two.

- [What Friday is](#what-friday-is)
- [Where memory goes](#where-memory-goes)
- [Learning and saying yes](#learning-and-saying-yes)
- [Chats](#chats)
- [Finding things](#finding-things)
- [Getting into a harness](#getting-into-a-harness)
- [Which harnesses](#which-harnesses)
- [Background rounds and agents](#background-rounds-and-agents)
- [Tools, servers and secrets](#tools-servers-and-secrets)
- [Setup, commands and updates](#setup-commands-and-updates)
- [Looked at and left out](#looked-at-and-left-out)

## What Friday is

- **A personal AI on harnesses the company already approved.** Many companies won't approve OpenClaw, Hermes and the like. They do allow Devin, Copilot, Codex and Claude Code. So Friday brings no runtime, no API key and no vendor.
- **The pages open with what it is: a personal AI that lives inside the apps you already use** (Dec 24, 0.11.4). "friday is personal ai.. that sits in all your harness, instaed of having a dedicated app". Before, they sold only the shared memory. Harnesses have memory and automations of their own now, so the pages say what Friday adds to those, and that somebody with one app gains little. What people expect of a personal AI and won't find, a phone app and acting for them, stands near the top.
- **No runtime dependencies.** That makes it easy to approve at work.
- **Four pieces: memory, 24/7, browser use, computer use** (Dec 15). "Keep the checklist simple." Everything else serves one of them.
- **Nothing tied to one stack, company, system or role** (Dec 23, 0.8.0). "We shouldnt have those as well.. because veerything can be different for every user or team right". It covers examples in help, skills and prompts too, because an AI copies the example it sees. A person teaches such things, or has a tool, skill or agent for them. Harnesses are the exception, as data.
- **What stays under that rule:** git, for the memory's history and for telling projects apart; `friday update` from Friday's own GitHub repository; secret patterns, which name vendors because their tokens have fixed shapes; and the browser preset, which is an ability and not a system (Dec 23).
- **Built first for people at companies, open to anyone** (Dec 24). "This is built specifically for enterprise right .. ofcourse individuals can also use it as well though.. no restrictions". The pages say it without the word enterprise, because readers then expect single sign-on, admin controls and audit logs, and Friday has none. It's about where people work, not what they do.
- **A page compares Friday with others, and says where they're better** (Dec 24). "how it differs from other like Hermes's , openclaw etc and where and why this is useful or why this is built like that?" Every claim about another project is linked and the page is dated. Check it again when you change it.
- **For any role, not only developers** (Dec 22, 0.4.0). "every thing should be built to make human life easy". The starter files say nothing about the user, and files in an existing home are never rewritten for it.
- **Don't repeat what harnesses do.** No permission rules, no secret scanner, no general coding advice. It costs tokens and causes conflicts.
- **Mac and Windows count as much as Linux.** Paths differ per system where harnesses differ, and CI runs on all three.
- **Local harnesses only, for now.** Cloud agents, company rules that block user hooks, and internal package registries wait until somebody needs them.

## Where memory goes

- **The files follow OpenClaw and Hermes:** SOUL, USER, MEMORY and a daily journal. People know them, and importing is easy. Their `AGENTS.md` is `RULES.md` here, because every coding harness reads `AGENTS.md` as project instructions.
- **Files that go into every chat are small and capped.** `teach` refuses to go over a cap without `--force`. Memory that is tended stays useful.
- **The journal only grows, and each curated file has one writer.** Agents add to the journal; only `teach`, `forget` and review change the curated files. Two writers at once would break them.
- **Every harness is told which fact goes where** (Dec 14). Without that, agents put work notes in MEMORY and edited SOUL. Hermes draws the same lines, except that Friday's journal takes what Hermes puts in MEMORY, so MEMORY stays small.
- **SOUL belongs to the user.** A wish for another tone is a rule; an agent never edits SOUL.
- **SOUL.md says what the AI is here for** (Dec 23, 0.9.0). Asked: "you are created to help the user , understand the user work". "Just this much is good enough", and "All four in SOUL.md". One purpose with three behaviors under it, because only behaviors change anything. The wording and its risks are in [wording](prompting.md#what-the-ai-is-here-for).
- **Saving the why is in SOUL too, his choice** (Dec 23). OpenClaw and Hermes keep what to save in instructions they own. Here a person can read, change or remove the line, and Friday can't improve it later in a file that has it.
- **An untouched SOUL gets those lines on `sync`; a changed one is asked about once** (Dec 23). Only the tone lines are compared, so a renamed AI still counts as untouched. Lines the user takes out stay out.
- **IDENTITY.md became two lines in SOUL.md** (Dec 16). A file of its own cost a read and a cap.
- **HEARTBEAT.md is gone** (Dec 16). No code read it. `friday status` shows background work.
- **Three scopes: everywhere, project, topic** (Dec 16). He asked for memory "globally, or at a project level, or like a topic level, or like a concept level". A concept is a topic, so there's no second kind to choose. A project's own shared rules beat all three.
- **A project's file grew out of the facts file** (Dec 16). It had one writer, one key and a reader already. Lines the user adds are kept.
- **Topics are matched by whole words, without a model** (Dec 16). Two at most per message, each once a chat, 1,500 characters. A list of topics in the instruction file was dropped, since every new topic would have rewritten every harness.
- **A project is a repository, or else the folder** (Dec 23, 0.8.0). `teach --project` used to refuse a folder without git, so it only worked for people who write code. Only folders inside the user's home count.
- **A repository is known by its git remote** (Dec 15). "repo key should be by git remote as well, should handle fork and clones." Folder names merged strangers and split clones. `upstream` wins over `origin`, because a fork is worked on as the project it came from. Read from git's files, not by running git, so hooks stay fast. Tokens and ports in the address are dropped.
- **Facts under an old folder name move to the new key** the first time it's seen, unless the key has its own file already. Notes under the old name are still read (Dec 15).
- **Everything learned lives under `memory/`** (Dec 16). The home had more than 20 entries at the top, most of them empty. Folders now appear when first written to.
- **An old home moves by itself, without losing a line** (Dec 16). Identical files are dropped, dated ones joined, and a clash is kept beside as `.old.md`.
- **Notes from the last three days are in every harness's instructions,** about 1,500 characters. A note saved in one is known in the next without a search. Leave out what `teach` saved, which is there already, and what the background job wrote, because that comes from chats that may hold anything.
- **Each change renders every harness again and is committed.** `~/.friday` is a git repository, so there is a history and an undo.
- **`~/.friday` is private to its owner,** 0700 on macOS and Linux, set again whenever Friday starts.
- **The user's own lines outrank learned ones, by place** (Dec 22, 0.4.0). Learned facts go straight into USER, MEMORY and SOUL, under a heading of their own. When every fact about yourself needs a review, people skip it and nothing is learned. Rules still wait for a yes.

## Learning and saying yes

- **The user's own harness does the learning.** The only approved models are inside it. It runs without a terminal, with tools off, in an empty folder, and with a mark (`FRIDAY_INTERNAL`) so Friday's own runs are never read back.
- **Learning is off until the person turns it on and picks a harness** (Dec 22, 0.4.0). It spends their quota and sends their chats to a model. A home where it already ran keeps running and says so once.
- **Plan first, then spend.** A run reads every transcript once without a model and skips chats with fewer than 2 prompts or 200 typed characters. New work comes first, then the busiest projects. Chats of one project share a call. At most 3 calls a run and 40 a day.
- **A project's chats are read oldest first** (Dec 15). "old show what happened and new says what's latest." Before, live chats went first, and an old chat could undo a newer one. An older chat read late can't contradict a fact or settle a doubt.
- **How far back is the user's choice:** 90 days, any number, or all. It counts back from the day learning was turned on, so nothing slides out while the backlog is read. Before learning is turned on it counts from now, so `status` doesn't call every old chat waiting (Dec 22).
- **A fact is a claim until three chats agree** (Dec 15). For a few hours new notes went straight into the next chat, though nothing in there was checked less. The model answers by number which known facts a chat confirms or contradicts.
- **A contradicted fact is fixed before it's dropped** (Dec 15). "can it be fixed, because it was created for a reason". If the chat shows what holds now, the fact changes in place and keeps what it said. If not, Friday drops it only when little depends on it, which it checks in `~/.friday` without a model. Otherwise it stays, marked "in doubt". Replacing it with a new unconfirmed fact was built first and undone the same day: the fact went missing for three chats.
- **Counting commands needs no model** (Dec 15). Commands are read from transcripts and counted per project. Looking around (`ls`, `grep`) and most of git don't count. A query that keeps coming back becomes an idea for a tool.
- **Repeated queries are known by their form,** an address or a word like get or describe, not by a list of vendors' commands (Dec 23, 0.8.0).
- **How work in a project is done is learned for any kind of project** (Dec 23): names, formats, order of steps, who says yes. It used to ask only about commits, branches and PR templates.
- **A rule for one project or topic is saved directly; one for everywhere waits** (Dec 16). The narrow one is easy to see and undo. The wide one changes every chat.
- **Two corrections make a proposed rule** (Dec 23, 0.10.0). One is chance. A rule that had to be repeated in three chats comes with the suggestion of a hook, since words aren't working. From thread-keeper, and from what Command Code calls taste.
- **Agents suggest, the user decides** (Dec 15). A suggestion is one line at the end of a reply. "Not now" goes to the ideas list. Chats ask about at most three waiting things, each once a day. A declined idea doesn't come back.
- **What the job learned comes up in chats** (fixed Dec 15). It used to be in neither the instructions nor the start hook until it was old, and proposals were seen only by people who ran `friday review`.
- **Review has three answers, and typing goes with the one you're on** (Dec 22, 0.6.0). "keep that simple.. like claude code asking question.. yes with text, no with text, later." An editor, a scope list and a project list are gone.
- **What the person types counts for more than the button** (Dec 22). "No, only in emails" is a yes for emails. If the words can't settle it, Friday asks again on the spot, and never guesses a project that doesn't exist.
- **A plain yes or no calls no model** (Dec 22). Typed words do, once for all answers. Without a harness they wait beside the rule until one can read them; one it couldn't settle isn't asked about every 15 minutes.
- **An answer applies at once** (Dec 22). A second "is this right?" would bring the clicks back, and undo is one word.
- **A no is remembered, with its reason** (Dec 22, 0.5.0). Dropped rules used to be deleted, so the next chat proposed them again.
- **One place for everything that waits** (Dec 22, 0.6.0): rules, drafts, ideas and findings. The answers sit inside each line's text, so an older Friday can still read the file.
- **A line written into Friday's part of a harness file goes to review** (Dec 23, 0.10.0). Sync used to overwrite it silently. The idea is from zhivko-kocev/friday (MIT).

## Chats

- **Saving happens by itself; asking an agent to remember is the extra.** Agents forget.
- **Every chat is kept as plain conversation.** Transcripts are mostly tool calls in different formats, and harnesses delete them (Claude Code after 30 days by default). Friday's copy follows Friday's rules: everything stays unless the user sets a limit.
- **Chats are in the git history** (Dec 14; the first design kept them out). "the chats should be git .. because they are part of user interaction". The cost: a deleted chat stays in the history until there's a purge command.
- **Scrubbing secrets is a setting, off by default** (Dec 14). "The agent or harness already has it .. we don't have to strip anything", then "Make it a setting". The harness keeps the same text on the same computer. It matters once `~/.friday` is pushed somewhere. Text isn't scrubbed before learning either: the model that reads it has seen it before.
- **Deleting a chat's file is remembered,** so the next copy doesn't bring it back.
- **Only the user's own chats are read.** Reviews a harness runs by itself, subagents and headless runs are skipped. On one real computer they were 295 of 331 Codex files and pushed the real ones out.
- **A catch-up with Friday is left out of what is learned and kept** (Dec 24, 0.11.0). "make sure it won't use that chat itself for learning and stuff Friday should skip that". The words of another chat, read out in this one, would come back as something the user did. What goes is the part from the message that led to a job up to the next message; everything else counts.
- **A stamp on what Friday prints tells a catch-up from the rest** (Dec 24). Asking the AI to say so fails when it forgets, and every harness but VS Code keeps command output in its copy of the chat. In VS Code it's the command itself; for a user's own script, the chat's id and the time. A copied old stamp, in a summary or a resumed chat, doesn't count.
- **What can't be told apart** (Dec 24): a later message about something the catch-up said is the user's own, so it counts. When one long message asks for work and a catch-up, the AI's words after the first job are left out.
- **`save-conversation --session` copies the transcript.** The chat is found by the id the harness gives the commands it runs, never by "the newest file", which may be another chat. It runs from the terminal, because only there is the id certain.
- **The agent writes the chat out itself only where Friday can't read it:** Devin Desktop and cloud sessions.
- **Friday reads a private copy of Devin's database** with Node's built-in SQLite, and only the active branch, so replies that were edited away don't come back. If that fails there are simply no Devin results.
- **VS Code's Copilot chats come from the files, not VS Code's index,** so older ones are found too. Only the first snapshot in a file is read; later records can be over 100 MB. The older event logs are kept apart, because the same id can hold another history.
- **Friday makes no second copy of what it can read.** Until Dec 14 it wrote one under `conversations/`.

## Finding things

- **Memory first, then past chats.** `recall` turns to chats when memory only half matches, or with `--deep`. Where `~/.friday` can't be written, it reads the harnesses' own files.
- **BM25, without an index on disk.** Counting words missed other forms and ranked a repeated word like a full match. Memory is small enough to score at once. `forget` wants every word to match, because what it matches is deleted.
- **Finding by meaning is the AI's part** (Dec 23, 0.10.0). crag downloads a model for it. "We don't want models in there". The AI already knows that couriers are drivers, so it gives three wordings, and a saved note carries other words. On questions kept back until the end, a reworded question found its note 1% of the time as typed and 96% with three wordings (`scripts/bench-recall.mjs held`). A model wrote both notes and questions, so real life will be lower.
- **A note must match enough of a wording to show** (Dec 23). "If nothing comes back, try other words" never worked, because something nearly always came back.
- **A chat's first message brings at most three notes, only clear matches** (Dec 23). A helpful note came in 25% of the time, an unrelated one in 3%. Noise in every chat costs more than a missed note, which `recall` still finds.
- **The fixed list of synonyms holds only everyday words** (Dec 23, 0.8.0). It was engineering jargon.
- **Project files can be searched and forgotten** like the rest (Dec 22).

## Getting into a harness

- **The content goes in, not a pointer to it.** Agents skip "read this file". Claude Code resolves imports, so it reads `~/.friday` live.
- **The person's AI is laid over the harness, never "You are X".** Each harness's own prompt already says who it is.
- **Only global files, never a project's.** Personal memory would be committed.
- **A file of Friday's own where the harness reads a folder, a marked part where it reads one file.** The part goes first, is replaced in place and comes out cleanly.
- **Codex's `AGENTS.override.md` gets it when that file is in use,** because Codex then reads nothing else.
- **Claude Code gets `rules/friday.md`, not `CLAUDE.md`.** Devin reads `CLAUDE.md` and would load Friday twice.
- **Skills go into the shared `~/.agents/skills`.** Most harnesses read it, and one copy each would show up twice.
- **Everything Friday installs is called `friday*` or marked,** so leftovers can be found.
- **The template is built in; `edit template` makes it yours.** A copy at install would freeze everyone on old wording.
- **Short instructions per harness, not per model** (Dec 15). "focus on harness specific only". One file serves every model in a harness. Claude Code and Codex get the short text; Devin and Copilot also route to small models and get the longer one. The list of what goes where stays in both.
- **Text for one model comes through the start hook** (Dec 14). A harness reads one file whatever the model, and only the hook knows it. The longest matching name wins.
- **The start hook brings what's true for this project.** What was taught is skipped, because the instructions have it.
- **Codex hears that SOUL is what the AI is for,** not only its tone (Dec 23), and still keeps its own way of running tasks.
- **A chat whose start hook didn't run gets its notes with the first message** (Dec 22). Devin skipped the hook in one real case.
- **Hooks are data, and Friday touches only its own.** They are known by their command. A settings file that isn't valid JSON is left alone.
- **A hook never gets in the way.** It always exits 0, starts by absolute path, reads its input as a stream and gives up after 3 seconds.
- **Copilot's hooks carry `command`, and Friday also registers `sessionStart`** (Dec 22). VS Code's local agent reads only that field, and only there can it take notes in.
- **Hooks leave a trace** (Dec 22). One line per run, without the content, so you can tell whether a harness runs them at all.
- **The terminal command is the way that always works; MCP is on top.** Companies can switch MCP off. But a command the agent runs is inside the harness's sandbox, while MCP servers and hooks start outside it, so MCP is the cleaner way to save where it's allowed.
- **MCP tools run the same command in the same process,** so the two never differ. Text goes after `--`, so a note can't be taken for an option.
- **MCP is registered through each harness's own command.** It knows its current format. A missing command isn't an error: Friday says what to run. `~/.claude.json` isn't backed up, because it holds live state.
- **MCP hints say what is true, not what gets through** (Dec 23, 0.10.0). Codex refuses a tool that says nothing about itself when nobody can approve it, so `recall` and `remember` never worked in unattended runs. Only `status` says it just reads. `teach` says it can replace something, and `run_tool` says the worst, because it runs the user's scripts.
- **Codex's sandbox gets one more writable folder, `~/.friday`.** Otherwise each save fails or asks. A permission profile is somebody's own security setting, so there Friday prints the line instead. Rendering the other harnesses from inside a sandbox may fail; the next sync catches up.
- **Friday finds out which harness called it.** Agents forget to say, and a wrong label is worse than none. The process tree comes before variables, because a harness started from another one inherits those.
- **A backup is one set per operation, kept only if something changed.** Five are kept. Saving memory isn't backed up this way; it has git.
- **Friday removes the empty folders it made, and no others** (Dec 22).
- **`backup restore` puts back all it says** (fixed Dec 22), Claude Code's MCP server and the schedule included.
- **Subagents and hooks are written once too** (Dec 15). A harness's own fields pass through as `<harness>.<field>`. Hooks get the harness's own JSON unchanged: one common form would hide what each can do.
- **"Agent" means two things, and one skill covers both** (Dec 15): work done without you, and a role inside a chat. It asks when it isn't clear.

## Which harnesses

- **Devin, then Copilot, Codex, Claude Code.** That is the order in lists and where wording gets the most care.
- **All of Copilot is one harness.** VS Code, terminal and app share their runtime and settings.
- **A harness is data.** One that moves its settings needs an edited file, not a release.
- **Adding one takes a file and a skill** (Dec 15). Others hard-code every target, so a new one waits for their release. `harness new` starts from the most similar one, `harness check` says what each part would do and refuses another harness's hooks file, since both would run every hook.
- **Gemini CLI and opencode are in; seven others are out** (Dec 23, 0.10.0). Nine were built. "Keep Gemini and opencode", then "Cut all seven": Qwen Code, Amp, Cline, goose, Junie CLI, Kiro and Zed. Each built-in one has to keep working after its next release. Anyone can add those with one file.
- **Antigravity stands beside Gemini CLI** (Dec 23). Google moved free, Pro and Ultra accounts there. Both read one file, so they share one part, worded for both. `agy` couldn't be installed where this was built; its engine was run instead, which showed three things the documentation didn't.
- **Harnesses not found by default are shown only where they are** (Dec 23).
- **"Harness" is the one word** (Dec 22 and 23). "Should we update the name from tools to harness". It was "tool" and "adapter" before. A tool is a script. `~/.friday/adapters` and `friday adapter` still work, because somebody may have a file there. Names an older version relies on stay: `--tool` in installed hooks, `job.runners[].tool`, `FRIDAY_TOOL`.
- **A broken harness file is skipped, not fatal** (Dec 23). One bad file used to stop every command. A built-in one with the same id is left out too: it would write to the paths the user just said were wrong.
- **What a file can't describe goes in the user's own script, which only reads and prints** (Dec 23). It can be in any language, and Friday does all the writing, so backups and uninstall need nothing new. A hooks file it prints without Friday's hooks is refused. It never holds a chat up: 3 seconds.
- **A harness that isn't here is noted, not written for** (Dec 22, 0.5.0). 0.4.0 wrote its files anyway, and those folders then passed for the harness. Nothing watches for it ("wouldnt it be bad?"). The next command a person runs adds it. An agent's command only mentions it, since settings of another app should change while somebody is looking.
- **One that isn't listed gets a prompt of one line** that points to `friday harness guide` (Dec 22). A short line survives copying and never goes out of date.
- **Importing copies; it doesn't merge.** The copies can be searched at once. Merging would give the curated files a second writer.

## Background rounds and agents

- **No resident process** (Dec 22, 0.5.1). Asked: "the friday deamon itself should be running in the bg 24/7". A daemon needs the scheduler to start it anyway, holds about 60 MB, keeps running the old version after an update and is one more thing to approve. A round with nothing to do takes 0.1 seconds. Build one when Friday has to answer something from outside within seconds.
- **A chat starts a round too** (Dec 22), when the last is too old. That covers a computer that just woke up, and one where scheduled tasks are blocked.
- **Missed hours come back once, the same day** (Dec 22). Older ones are dropped. A daily agent counts by the day, so it doesn't drift.
- **One round at a time.** One lock and one daily budget. Hermes runs jobs side by side; Friday spends the user's company quota.
- **A long prompt can go to a harness in a file** (Dec 22). A newer Devin no longer reads it from the input.
- **A call counts only when the harness started** (Dec 22). A broken PATH used to spend the whole day's budget.
- **The PATH from when it was turned on comes first, the current one second** (Dec 22), so a harness installed later is found.
- **The Windows task is written in full** (Dec 22). Microsoft's defaults don't start it on battery. A window may flash: hiding it takes a trick that security software reports as evasion.
- **The Linux timer goes by the clock** (Dec 22), because catching up doesn't work for one that counts minutes.
- **Status asks the scheduler whether the entry is there** (Dec 22), and says nothing when it can't be asked.
- **Several harnesses, in order or taking turns** (Dec 22). "user should have the control to select the harnes, model, effort or whatever.. they can add multiple". One list for all background work; the tidy can have its own.
- **The list of models has three layers:** what ships, what the harness's own command lists, and what the user adds. Shipped lists go stale. A name that isn't listed is a warning, not an error. Where a harness routes by itself, that's the suggestion, since the vendor sees load and price. A retired profile falls back to the suggested one.
- **A picked model is tested on the spot, if the person agrees** (Dec 22). It says hello. Lists can't tell what an account may use.
- **A missing command is waited for, not installed** (Dec 22). Friday shows the official line and goes on once the command is there. Running a script from the web on a managed computer is the person's own act.
- **Friday ships no agents** (Dec 15; three did before). "we don't have to build pre defined agents for sprint like that.. user can ask and it will or should build like that".
- **An agent checks first, without a model, then drops what's solved, then limits itself.** What the check no longer prints is ticked off. An open item comes back after `remind` hours. A line you tick stays done until the item changes.
- **`prepare` drafts and never acts.** The item is passed as data, and tools are off.
- **Without a command, Friday hands the job to a chat** (Dec 24, 0.11.0). "how can we manage if the cli is not there or available". The chat's model answers, and Friday picks, checks and saves with the code a round uses, so a chat can't save what a round couldn't. MCP sampling would do this without a chat, but it's being taken out of the protocol and no harness here offers it.
- **Three ways, in this order: the command inside the app, the app's own schedule, a catch-up in a chat** (Dec 24). The first works with everything closed. The second needs the app open, and the user or their company can turn it off. "Not sure if the app schedule can be disabled or not .. just in case we will have this as well": the third always works, so it stands alone.
- **The command inside an app is used only on a yes** (Dec 24), kept as `job.inside`. A company may have left it out of the terminal on purpose.
- **The user pastes one message to make the app's scheduled task** (Dec 24). Friday can't add it from outside, and never looks for it in the app's files. The first job asked for shows that it works; use of the app without one shows that it stopped.
- **A job goes out in parts of 15 KB, with a code at the very end** (Dec 24). Every harness cuts long output, and some cut the middle without a word. An answer without the code came from half a job and isn't saved.
- **A job is lent for 30 minutes** (Dec 24), since a chat can be closed at any moment. An answer that can't be read twice waits for later.
- **An answer goes back in a file when nobody is there** (Dec 24). Claude Code asks about every command with JSON in it, however often it was told "always allow". A file in the folder of the scheduled chats, and a command that names it, get through. Codex refuses `finish_job` when nobody can approve, because its hint says truthfully that it can replace something; there the command gets through. The job's last lines name each way.
- **The AI offers a catch-up once a day, and only when nothing else can do the work** (Dec 24). It never starts one by itself in a chat of the user's.
- **Findings reach the user in chats they open anyway,** three a day at most. Friday has no screen of its own.
- **An agent can be made from a sentence** (Dec 22, 0.7.0). The model fills in a form that Friday checks. It can't name a command, so a slip can't put a script on a schedule. It stays off until turned on.
- **What reads old chats gets no tools** (Dec 24, 0.11.3). A chat can hold anybody's text, and a sentence in it could talk the model into saving something nobody reviews. Codex was offered Friday's own tools there, and used them once 0.10.0 told it they were safe. `scripts/check-headless.mjs` lists what each harness really offers, for free.
- **An older version of a harness gets the older command** (Dec 24, 0.11.3), as data (`headless.older`), so a fix for new versions doesn't stop learning on old ones.
- **Times of day, an order, and an agent's own last result** (Dec 23, 0.10.0), within 15 minutes. Hermes keeps a gateway running for this.
- **The activity log is code, not a model.** Tools give the facts exactly. Each change is written once, dated when it happened. A source that fails keeps its last state, so an outage doesn't read as everything closed.
- **The weekly tidy sets aside and never deletes** (Dec 15). After Hermes' curator. It waits for two idle hours, and the first look only starts the clock. It doesn't ask, because one command brings a thing back.

## Tools, servers and secrets

- **Agents write the tools** (Dec 14). Connectors for every system can't keep up, and raw answers are long: in a test, 24 KB became 1.2 KB. Never scraped web pages, and never a browser's cookie store: the user copies a cookie over.
- **Friday knows no system** (Dec 14, then Dec 23). GitHub and Jira began as defaults, became optional, and were removed in 0.8.0 with three built-in checks. An AI now writes such a script once, limits like "idle for two days" included. Homes that used them are told what stopped; their files aren't changed.
- **Details a tool prints reach the AI that prepares something, and cut output is an error** (Dec 23). Half a list used to read as "solved".
- **The agent doing a task only notes an idea for a tool** (Dec 14). Building pulls it off the task. A round drafts one, with its own tools off, and the draft reaches nobody until approved.
- **What writes, and what is a draft, never runs in the background** (Dec 14).
- **Secrets are never in a tool's folder,** since `~/.friday` is a git repository. A tool that looks like it holds one doesn't run.
- **Secrets are in `~/.friday/.env`, read on every use** (Dec 14). Cookies expire daily, and a variable is fixed when a program starts. The file wins over the environment. "build first, then make it work, then worry about security": tighter file permissions and redaction are R32.
- **Abilities are MCP servers, registered everywhere** (Dec 15). One line in `friday.json` serves all harnesses. Friday touches only what it added. Browser use is ready made; computer use waits until a server is verified on Mac and Windows.

## Setup, commands and updates

- **Setup asks everything first and writes nothing before the end** (Dec 22, 0.4.0). Stopping halfway used to leave half an install.
- **Naming harnesses or `--yes` skips the questions,** for scripts.
- **What setup says about chats was checked in the code** (Dec 22). Only the count of repeated commands reads tool calls, and setup says so. Chats and sizes come from the files alone, so it's quick.
- **It speaks as Friday, and each step's title is its question** (Dec 22, 0.5.0). "should we go with first person view?"
- **Copying, searching and learning stay three questions** (Dec 22). Searching sends nothing. Learning sends text to a model and costs quota. One question would hide that.
- **Another program called friday is named, not fought** (Dec 23). Setup leaves its command and folder alone.
- **Five words for everything: list, show, add, update, remove** (Dec 22, 0.7.0). "simple and straight forward like crud". Help went from 40 commands to 22.
- **`agent` is everything that works in the background** (Dec 22). Job, program, curator and digest were four names for how Friday is built.
- **`remove` sets aside** (Dec 22), and undo brings it back. Only removing a backup deletes, and says so.
- **`install`, `sync`, `update`, `remember`, `teach` and the like keep their names** (Dec 22). Everyone knows them.
- **Old command names keep working, unlisted** (Dec 22). Installed hooks and scripts call them. So do file names and settings, since an older version may read the same home.
- **One settings file, by command or by hand** (Dec 22). Each setting is described once in `SETTINGS`. Keys are never renamed.
- **Help comes from one registry** (Dec 22), and so does the check of options.
- **One look, plain when piped** (Dec 22). Scripts and agents get no color and no wrapping.
- **`sync` reports what changed,** not everything it looked at (Dec 22).
- **A harness's command found outside the PATH is added for this run only** (Dec 22). Whether `friday` itself is on the PATH is judged by the PATH it was started with.
- **No `setx PATH` hint on Windows** (Dec 22). It can cut the PATH at 1,024 characters.
- **A launcher outside the Node version manager** (Dec 22). Removing a Node version used to break hooks. Not a shell alias: harnesses start hooks without one.
- **`--version` names the build** (Dec 22), so it's plain whether a change is in.
- **`update` follows releases, and main until there is one** (Dec 22). A branch can be followed for testing, and every switch prints the way back. A clone with local changes isn't moved. The look for a new version runs once a day, for a person at a terminal.
- **`status` shows the work, `doctor` checks the setup** (Dec 16). They were one command before.
- **Source files are in folders by what they do** (Dec 24, 0.11.2). "fix the readme and docs and src folder", "Organize nicely". `cli.ts` stays at the top, because links, hooks, schedules and MCP entries on people's computers name `dist/src/cli.js`. `harnesses/builtin.ts` stays, because older versions look for it before they trust a command called friday. An update leaves the old files in `dist/`; nothing reads them.

## Looked at and left out

- **A guard against going in circles** (Dec 15): "Add to roadmap". TokenEconomizer uses a second model as the judge, and a hook on every action costs a process each time. A version without a model is R43.
- **Memory per app in a monorepo** (Dec 23). `teach --project` with a rule that names the app does it. Off the roadmap.
- **One inbox file for ideas and tool ideas** (Dec 16). They go through different steps.
- **A second hidden folder beside `.cache/`** (Dec 16). Nothing needs it.
- **Renaming `programs/`** (Dec 16). Every saved path would break, for a word.
- **A fork with its own memory** (Dec 15). Two scopes to join at each start, for little.
- **One fact per subject** (Dec 23). Contradicted facts are fixed already.
- **Scoring skills as helpful or harmful** (Dec 23). A model's guess about its own work isn't evidence. Friday doesn't judge its own results yet.
- **Chat apps and webhooks** (Dec 23). They need something always on.
- **Most of frenemy and C3** (Dec 24), which let one AI app ask another. Workers with their own copy of a project, panels of reviewers and choosing by remaining quota are bigger than all of Friday. A small second opinion is R50. Both bugs above came from reading their issues.
- **Reaching Friday from a phone, through a private repository, Teams or the like** (Dec 24). "I think maybe we shouldnt go in this route .. if needed they can build there own i guess". It needs something listening all day, anyone who can write to that place could steer the computer, and it ties the core to one company's system.
- **A skill for front-end taste, and Microsoft's Agensh** (Dec 23). The first is a skill anyone can add. The second runs hundreds of agents and needs Docker, a git server, a chat server and a database.
