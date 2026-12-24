import type { Ctx } from '../lib/context.js';
import { rows, style, title } from './ui.js';

/**
 * Every command, described once. `friday`, `friday --help`, `friday help <command>` and
 * `friday <command> --help` all print from here, and it is also what checks the options a command is given.
 */
export interface Command {
  name: string;
  aliases?: string[];
  /** For a command from before 0.7.0: what does the same now. */
  now?: (pos: string[]) => string | undefined;
  /** One line for the list of commands. */
  about: string;
  /** Longer, on the command's own page. */
  more?: string;
  /** How it is typed, without `friday`. */
  usage: string[];
  parts?: Array<[string, string]>;
  options?: Array<[flag: string, about: string]>;
  examples?: Array<[command: string, about: string]>;
  /** Related commands. */
  see?: string[];
}

export const GROUPS: Array<{ name: string; commands: Command[] }> = [
  {
    name: 'Get started',
    commands: [
      {
        name: 'install',
        about: 'Set Friday up, one step at a time, or add it to more harnesses',
        more: 'Without a name it walks you through setup, a question at a time: your harnesses, what to call your AI, what to copy, whether it searches and learns from your chats. Every question has a default and says how to change it later. Nothing is written until you confirm. Run it again any time to change your answers.',
        usage: ['install', 'install <harness>...', 'install --yes [options]'],
        options: [
          ['--yes', 'No questions: every harness found on this computer, and the defaults. Background learning stays off'],
          ['--all', 'Every harness Friday knows, found or not'],
          ['--name <name>', 'What to call your AI'],
          ['--about <text>', 'A line about you, for USER.md'],
          ['--import, --no-import', 'Copy the instructions and memories your harnesses already have, or not'],
          ['--old-chats, --no-old-chats', 'Make the chats already on this computer searchable, or only new ones'],
          ['--learn <harness/model/effort>', 'Turn background learning on with this harness; repeat it to add more'],
          ['--backfill <days|all>', 'How many days of older chats to learn from'],
          ['--no-mcp', "Don't register Friday's MCP server. `friday install <harness>` adds it later"],
          ['--anyway', 'Add Friday to a harness it can\'t find here. Without it, nothing is written until the harness is on this computer'],
        ],
        examples: [
          ['install', 'Guided setup'],
          ['install codex', 'Add one more harness'],
          ['install --yes --learn copilot/fusion/balance', 'Set up without questions'],
        ],
        see: ['config', 'uninstall', 'update'],
      },
      {
        name: 'update',
        aliases: ['upgrade'],
        about: 'Get the newest version, or try a branch',
        more: 'Friday follows releases. To try something that isn\'t released, switch to its branch; `friday update` then follows that branch until you go back.',
        usage: ['update', 'update --branch [name]', 'update --default'],
        options: [
          ['--check', 'Only say whether there is something newer'],
          ['--branch [name]', 'Switch to a branch and follow it. Without a name, pick from a list'],
          ['--default', 'Go back to releases'],
        ],
        examples: [
          ['update --branch main', "Try what's on main"],
          ['update --default', 'Back to normal'],
        ],
        see: ['version'],
      },
      {
        name: 'uninstall',
        about: 'Take Friday out of your harnesses',
        more: 'Your own instructions, skills and settings in those harnesses stay as they are. Your memory in ~/.friday stays too, unless you ask to set it aside.',
        usage: ['uninstall', 'uninstall <harness>...', 'uninstall --purge'],
        options: [
          ['--all', 'Every harness'],
          ['--purge', 'Every harness, and move ~/.friday aside so the next install starts fresh. Nothing is deleted'],
          ['--yes', "Don't ask first"],
        ],
        see: ['install', 'backup'],
      },
      {
        name: 'config',
        aliases: ['settings'],
        about: 'See and change settings',
        more: 'Every setting is in ~/.friday/friday.json. Edit the file or use this command, whichever you like: both do the same thing.',
        usage: ['config', 'config <setting>', 'config <setting> <value>', 'config edit'],
        parts: [
          ['<setting>', 'Show one setting'],
          ['<setting> <value>', 'Change it and apply the change'],
          ['reset <setting>', 'Back to its default'],
          ['edit', 'Open friday.json in your editor, then apply it'],
          ['path', 'Print where the file is'],
        ],
        options: [['--json', 'Print the settings as JSON']],
        examples: [
          ['config job.callsPerDay 20', 'At most 20 model calls a day'],
          ['config scrub on', 'Take keys and passwords out of copied chats'],
        ],
        see: ['sync', 'job'],
      },
    ],
  },
  {
    name: 'Your memory',
    commands: [
      {
        name: 'remember',
        about: 'Add a note to today\'s journal',
        usage: ['remember "<note>"', 'remember -'],
        options: [
          ['--also "<words>"', 'Other words someone may look for it by, with commas'],
          ['--tag <tag>', 'Tag the note; repeat it for more'],
        ],
        examples: [
          ['remember "Prices go up in March"', ''],
          ['remember "The till closes at six" --also "opening hours, cash desk"', 'Found by those words too'],
        ],
        see: ['teach', 'recall'],
      },
      {
        name: 'recall',
        about: 'Search everything Friday knows, past chats included',
        usage: ['recall "<words>"', 'recall "<words>" "<the same in other words>" ...'],
        options: [
          ['--deep', 'Search past chats even when memory has an answer'],
          ['--limit <n>', 'Most results to show (20)'],
        ],
        examples: [
          ['recall "march prices"', ''],
          ['recall "late orders" "overdue deliveries" "delayed shipments"', 'Finds a note however it was put'],
        ],
        see: ['remember', 'forget'],
      },
      {
        name: 'teach',
        about: 'Teach something that should always hold: a fact, a rule, a skill',
        more: 'Without an option it reaches every harness. What you teach comes before anything Friday learns by itself.',
        usage: ['teach "<what>"', 'teach --project "<what>"', 'teach --topic <name> "<what>"', 'teach --skill <name> --description "<when>" -'],
        options: [
          ['--as user|rule|memory', 'About you, how to work, or a fact; worked out from the words when left out'],
          ['--project', 'Only in the project you are in: its repo, or else the folder'],
          ['--topic <name>', 'Only when a prompt is about this subject'],
          ['--skill <name>', 'Keep steps as a skill every harness can follow'],
          ['--description <when>', 'With --skill: when to use it'],
          ['--force', 'Add it even when the file is at its limit'],
        ],
        examples: [
          ['teach "I lead the support team"', ''],
          ['teach "always answer in short paragraphs"', ''],
          ['teach --topic email "sign with my first name"', ''],
        ],
        see: ['edit', 'topic', 'forget'],
      },
      {
        name: 'forget',
        about: 'Remove what matches, after showing it',
        usage: ['forget "<keywords>"', 'forget "<keywords>" --yes'],
        options: [['--yes', 'Delete the matches; without it they are only shown']],
        see: ['undo', 'recall'],
      },
      {
        name: 'edit',
        about: 'Open a memory file in your editor',
        usage: ['edit <soul|user|rules|memory>'],
        parts: [
          ['soul', 'Who your AI is: its name, how it talks, what it is here for'],
          ['user', 'Who you are'],
          ['rules', 'How it should work'],
          ['memory', 'Facts every session needs'],
          ['template', 'The instructions around them, to make them your own'],
        ],
        see: ['teach', 'template'],
      },
      { name: 'undo', about: 'Take back the last change to your memory', usage: ['undo', 'undo --list'], options: [['--list', 'Show what changed, newest first'], ['-n <count>', 'With --list: how many changes to show (20)']], see: ['backup'] },
      {
        name: 'topic',
        aliases: ['topics'],
        about: 'Memory for one subject, brought in when a prompt is about it',
        usage: ['topic', 'topic show <name>', 'topic add <name>', 'topic update <name>', 'topic remove <name>'],
        parts: [
          ['list', 'Every topic, and the words that bring it in'],
          ['show <name>', 'Print one'],
          ['add <name>', 'Start one'],
          ['update <name>', 'Open one in your editor'],
          ['remove <name>', 'Take one away. It is kept aside, not deleted'],
        ],
        options: [
          ['--description <text>', 'With add: what it covers'],
          ['--when "<a, b>"', 'With add: words that bring it in'],
          ['--projects <name,...>', 'With add: projects whose sessions always start with it'],
          ['--yes', "With remove: don't ask first"],
        ],
        see: ['teach'],
      },
      {
        name: 'project',
        aliases: ['projects'],
        about: 'What Friday knows about each of your projects',
        more: 'Without a name, show and update take the project you are in.',
        usage: ['project', 'project show [name]', 'project update [name]', 'project remove <name>'],
        parts: [
          ['list', 'Every project, and where work on it stands'],
          ['show [name]', 'All it knows about one'],
          ['update [name]', 'Open its file in your editor'],
          ['remove <name>', 'Forget one. It is kept aside, not deleted'],
        ],
        options: [
          ['--all', 'With show: also what it dropped'],
          ['--yes', "With remove: don't ask first"],
        ],
        examples: [['teach --project "dates are day first"', 'Add to the one you are in']],
        see: ['teach', 'topic'],
      },
    ],
  },
  {
    name: "What's going on",
    commands: [
      { name: 'status', about: "What's running, what waits for you, where your work stands", usage: ['status'], see: ['job', 'doctor'] },
      {
        name: 'review',
        about: 'Say yes, no or later to what waits for you, in your own words if you like',
        more: 'Rules picked up from your chats, tool drafts, ideas, and what your agents found, one by one. Start typing on Yes or No to add your own words, like "only for email" or "no, just that once". The harness you picked for background work reads them and works out the wording and where a rule applies; you see the result, and `friday undo` takes it back. Without one, your words wait for your next chat. The options below are for harnesses and scripts.',
        usage: ['review', 'review --accept 1,2 --reject 3', 'review --accept 1 --text "<your wording>"'],
        options: [
          ['--accept <n,...|all>', 'Keep these'],
          ['--reject <n,...|all>', 'Drop these'],
          ['--text <wording>', 'With --accept and one number: keep it in these words'],
          ['--project <name>', 'With --accept: only in this project, instead of everywhere'],
          ['--topic <name>', 'With --accept: only for this topic'],
          ['--why <reason>', 'With --reject: why not'],
        ],
        see: ['job', 'edit'],
      },
      { name: 'doctor', about: 'Check that Friday is set up right everywhere', usage: ['doctor'], options: [['--files', 'List everything Friday wrote outside ~/.friday']], see: ['sync'] },
      {
        name: 'sync',
        about: 'Bring every harness up to date after you edited files in ~/.friday',
        usage: ['sync', 'sync --dry-run', 'sync <harness>...'],
        options: [['--diff', 'Also show the changed lines']],
        examples: [['sync --dry-run', 'What it would change, without changing it']],
        see: ['config', 'harness'],
      },
    ],
  },
  {
    // One set of verbs: list (also with no word at all), show, add, update, remove.
    name: 'Add, change and remove',
    commands: [
      {
        name: 'harness',
        aliases: ['harnesses'],
        about: 'The AI apps Friday is in: Copilot, Devin, Codex, Claude Code, or one you add',
        more: 'Adding and removing with a name is the same as `friday install <name>` and `friday uninstall <name>`. `update` brings Friday\'s part of a harness up to date; it doesn\'t update the harness itself.',
        usage: ['harness', 'harness show <name>', 'harness add [name]', 'harness update [name]', 'harness remove <name>'],
        parts: [
          ['list', 'Every harness Friday knows, and whether it is in it. The same as no word at all'],
          ['show <name>', 'Where Friday writes for it, what it can do, and its models'],
          ['add [name]', 'Put Friday in it. A name Friday doesn\'t know gets you a prompt your AI adds it from'],
          ['update [name]', 'Bring Friday\'s part up to date, in one or in all'],
          ['remove <name>', 'Take Friday out of it. Your own settings there stay'],
          ['models [name]', 'The models each can use for background work, and how to find their names'],
          ['import [name]', 'Copy the instructions and memories it has of its own'],
          ['prompt [name]', 'A prompt to paste into your AI, which then adds a harness Friday doesn\'t know'],
          ['guide', 'The steps that prompt points your AI to'],
          ['new <id>', 'Start a file for a new harness'],
          ['check <id>', 'Say what that file would do on this computer'],
        ],
        options: [
          ['--instructions', 'With show: print exactly what it is told'],
          ['--model <model>', 'With show: also what this model gets at session start'],
          ['--anyway', 'With add: even when Friday can\'t find it here'],
          ['--no-mcp', "With add: without Friday's MCP server"],
          ['--import', 'With add: also copy its own instructions and memories'],
          ['--diff', 'With update: also show the changed lines'],
          ['--refresh', 'With models: ask the harness again instead of using the list from today'],
          ['--like <harness>', 'With new: start from the harness it most resembles'],
          ['--name <name>', 'With new: its name'],
          ['--yes', "With remove: don't ask first"],
          ['--json', 'With list or models: print them as JSON'],
        ],
        examples: [
          ['harness add codex', 'Add one'],
          ['harness add "Acme Agent"', 'One Friday doesn\'t know yet'],
        ],
        see: ['install', 'agent'],
      },
      {
        name: 'agent',
        aliases: ['agents'],
        about: 'What works in the background: learning from your chats, and agents of your own',
        more: 'Your computer starts them every 15 minutes, and so does a chat you open. An agent reports or prepares something for you to read; it never sends or changes anything. `learning` and `tidy` come with Friday.',
        usage: ['agent', 'agent show <name>', 'agent add "<what and when>"', 'agent update <name> ["<what to change>"]', 'agent remove <name>', 'agent on|off <name>', 'agent run [name]'],
        parts: [
          ['list', 'Every agent, whether it is on, and when it last ran. The same as no word at all'],
          ['show <name>', 'What it does, when, and what it found'],
          ['add "<what>"', 'Make one from a sentence. Your harness writes it, you see it, and it stays off until you turn it on'],
          ['update <name>', 'Change one in your words, or in your editor when you give none'],
          ['update learning', 'Pick which harnesses and models do background work, for every agent'],
          ['remove <name>', 'Take one away. It is kept aside, not deleted'],
          ['on, off <name>', 'Turn one on or off'],
          ['run [name]', 'Run one now, or everything that is due'],
          ['test', 'Ask each harness you picked to say hello: one small model call each'],
        ],
        options: [
          ['--with <harness/model/effort>', 'With update learning: who does it, without questions; repeat it for more. `codex/schedule`: on a schedule in its app. `devin/chat`: in a chat, when you ask'],
          ['--take-turns, --in-order', 'With update learning: spread the work over them, or use the next only when the first fails'],
          ['--backfill <days|all>', 'With on learning: how many days of older chats to learn from'],
          ['--days <n>', 'With show activity: how far back (7)'],
          ['--limit <n>', 'With run: most model calls to make'],
          ['--detach', 'With run: let it go on by itself, and give the terminal back'],
          ['--all', "With show: also what's handled"],
          ['--yes', "With remove: don't ask first"],
        ],
        examples: [
          ['agent add "every Friday at 4, remind me to write my report"', ''],
          ['agent on learning', 'Learn from your chats'],
          ['agent update learning --with copilot/fusion/balance', 'Who does background work'],
        ],
        see: ['review', 'harness'],
      },
      {
        name: 'skill',
        aliases: ['skills'],
        about: 'Steps you repeat, kept once for every harness',
        usage: ['skill', 'skill show <name>', 'skill add <name> --description "<when>" "<steps>"', 'skill update <name>', 'skill remove <name>'],
        parts: [
          ['list', 'Your skills, and when each was last used'],
          ['show <name>', 'Print one'],
          ['add <name>', 'Keep steps as a skill; `-` reads them from what is piped in'],
          ['update <name>', 'Open one in your editor'],
          ['remove <name>', 'Take one away. It is kept aside, not deleted'],
        ],
        options: [
          ['--description <when>', 'With add: when to use it'],
          ['--all', "With list: also Friday's own"],
          ['--yes', "With remove: don't ask first"],
        ],
        see: ['tool', 'teach'],
      },
      {
        name: 'tool',
        aliases: ['tools'],
        about: 'Small scripts that answer a question about one of your systems',
        usage: ['tool', 'tool show <name>', 'tool add <name>', 'tool update <name>', 'tool remove <name>', 'tool run <name> [args]...'],
        parts: [
          ['list', 'Every tool'],
          ['show <name>', 'What it does, how it signs in, where it is'],
          ['add <name>', 'Start one. Easier: ask your AI for it'],
          ['update <name>', 'Open its script in your editor'],
          ['remove <name>', 'Take one away. It is kept aside, not deleted'],
          ['run <name>', 'Run one'],
          ['queue', 'Ideas and drafts; `friday review` asks you about them'],
          ['approve <name>', 'Keep a draft'],
          ['reject <name>', 'Drop a draft'],
          ['want <name> "<note>"', 'Note an idea; Friday drafts it in the background'],
        ],
        options: [
          ['--description <text>', 'With add: what it prints'],
          ['--system <name>', 'With add: what it talks to'],
          ['--auth <token|cookie|cli|none>', 'With add: how it signs in'],
          ['--secret-env <NAME>', 'With add: the variable in ~/.friday/.env that holds its secret'],
          ['--yes', "With remove: don't ask first"],
        ],
      },
      {
        name: 'server',
        aliases: ['servers'],
        about: 'MCP servers every one of your harnesses gets',
        usage: ['server', 'server show <name>', 'server add <name> -- <command>...', 'server update <name> -- <command>...', 'server remove <name>'],
        examples: [['server add browser', 'Browser use, ready made']],
      },
      {
        name: 'backup',
        aliases: ['backups'],
        about: "Copies of your harnesses' files from before Friday changed them",
        usage: ['backup', 'backup add', 'backup restore [n]', 'backup remove <n>'],
        parts: [
          ['add', 'Make one now'],
          ['restore [n]', 'Put one back: 1 is the newest'],
          ['remove <n>', 'Delete one'],
        ],
        options: [['--yes', "With remove: don't ask first"]],
      },
    ],
  },
];

/**
 * Commands that aren't in the list: names from before 0.7.0, which keep working for people, scripts and skills that
 * use them, and what only harnesses run.
 */
const UNLISTED: Command[] = [
  {
    name: 'job',
    now: (p) => ({ on: 'agent on learning', off: 'agent off learning', use: 'agent update learning', test: 'agent test', run: 'agent run' })[p[0] ?? ''] ?? 'agent show learning',
    about: 'Background learning: turn it on or off, pick who does it',
    more: 'Friday learns from your finished chats with a harness you already have, on that harness\'s quota. It is off until you turn it on and pick one.',
    usage: ['job', 'job on', 'job off', 'job use [harness/model/effort]...', 'job test', 'job run', 'job next [id part]', 'job done <id> -'],
    parts: [
      ['on', 'Turn it on'],
      ['off', 'Turn it off'],
      ['use', 'Pick the harnesses and models. Alone, it asks; or name them, in the order to try'],
      ['test', 'Ask each one you picked to say hello: one small model call each'],
      ['run', 'Do a round now'],
      ['next', "What a chat runs when it catches up: the next job, or a part of one. Your AI's command, not yours"],
      ['done', "What it gives a job's answer back with, on stdin or in a file"],
    ],
    options: [
      ['--backfill <days|all>', 'With on: how many days of older chats to learn from'],
      ['--take-turns, --in-order', 'With use: spread the work over the harnesses, or use the next only when the first fails'],
      ['--limit <n>', 'With run: most model calls to make'],
      ['--detach', 'With run: let it go on by itself, and give the terminal back'],
      ['--scheduled', 'With run: how your computer starts it. With next: a schedule in an app asks'],
      ['--file <path>', 'With done: the file the answer is in'],
    ],
    examples: [
      ['job use copilot/fusion/balance devin', 'Copilot first, Devin when it fails'],
      ['job on --backfill 30', 'Learn from the last 30 days too'],
    ],
    see: ['models', 'review', 'config'],
  },
  {
    name: 'program',
    now: (p) => ['agent', ...p.filter((x) => x !== 'list')].join(' '),
    aliases: ['programs'],
    about: 'Agents that check or prepare things for you on a schedule',
    more: 'Ask any of your harnesses for one, like "every morning, list what waits for my review". It is a file in ~/.friday/programs.',
    usage: ['program', 'program run <name>', 'program on <name>', 'program off <name>'],
    parts: [
      ['run <name>', 'Run it now'],
      ['on <name>', 'Turn it on'],
      ['off <name>', 'Turn it off'],
    ],
    options: [['--force', 'Accepted for older scripts: `run` always runs now']],
    see: ['digest'],
  },
  {
    name: 'curator',
    now: (p) => (p[0] === 'run' ? 'agent run tidy' : !p[0] || p[0] === 'status' ? 'agent show tidy' : undefined),
    about: 'The weekly tidy of skills, tools and topics nobody uses',
    more: 'It sets things aside and never deletes them.',
    usage: ['curator', 'curator run', 'curator restore <name>', 'curator pin <name>', 'curator unpin <name>'],
    parts: [
      ['run', 'Tidy now'],
      ['restore <name>', 'Bring one back'],
      ['pin <name>', 'Never set this one aside'],
      ['unpin <name>', 'Let it be set aside again'],
    ],
  },
  { name: 'digest', now: () => 'review', about: 'What your agents found', usage: ['digest', 'digest done <n,...>'], parts: [['done <n,...>', "Tick off what's handled"]], options: [['--all', 'Also what is ticked off']], see: ['program'] },
  {
    name: 'activity',
    now: (p) => (p[0] === 'poll' ? 'agent run activity' : 'agent show activity'),
    about: 'What happened in your systems, as your own tools report it',
    usage: ['activity', 'activity poll', 'activity status'],
    parts: [
      ['poll', 'Look now'],
      ['status', 'Where it looks, and when it last did'],
    ],
    options: [['--days <n>', 'How far back (7)']],
  },
  {
    name: 'models',
    now: (p) => ['harness models', ...p].join(' '),
    about: 'The models each of your harnesses can use, and how to find their names',
    usage: ['models [harness]...'],
    options: [
      ['--refresh', 'Ask the harnesses again instead of using the list from today'],
      ['--json', 'Print them as JSON'],
    ],
    see: ['job'],
  },
  {
    name: 'adapter',
    now: (p) => ['harness', ...p.filter((x) => x !== 'list')].join(' '),
    aliases: ['adapters'],
    about: 'The harnesses Friday works with, and adding one it doesn\'t know',
    usage: ['adapter', 'adapter prompt [name]', 'adapter new <id> [--like <harness>]', 'adapter check <id>'],
    parts: [
      ['prompt [name]', 'A prompt to paste into your AI, which then adds a harness Friday doesn\'t know'],
      ['guide', 'The steps that prompt points your AI to'],
      ['new <id>', 'Start a file for a new harness'],
      ['check <id>', 'Say what it would do on this computer'],
    ],
    options: [
      ['--like <harness>', 'With new: start from the harness it most resembles'],
      ['--name <name>', 'With new: its name'],
      ['--json', 'Print every harness as JSON'],
    ],
  },
  {
    name: 'render',
    now: (p) => `harness show ${p[0]} --instructions`,
    about: 'Print exactly what a harness is told',
    usage: ['render <harness>'],
    options: [['--model <model>', 'Also what this model gets at session start']],
  },
  {
    name: 'import',
    now: (p) => ['harness import', ...p].join(' '),
    about: 'Copy what your harnesses already know: their instructions and memories',
    usage: ['import [harness]...'],
    see: ['install'],
  },
  {
    name: 'facts',
    now: (p) => (p[0] === 'scan' ? undefined : 'project'),
    about: 'What Friday learned about each project',
    usage: ['facts', 'facts scan'],
    parts: [['scan', 'Count the commands you repeat, now']],
    options: [['--all', 'Also the ones it dropped']],
  },
  {
    name: 'ideas',
    now: () => 'review',
    aliases: ['idea'],
    about: 'Skills, tools and agents Friday thinks are worth making',
    usage: ['ideas', 'ideas done <n,...>', 'ideas reject <n,...>'],
    parts: [
      ['done <n,...>', 'It was made'],
      ['reject <n,...>', "Don't suggest it again"],
    ],
    options: [['--all', 'Also the ones made or rejected']],
  },
  { name: 'suggest', about: 'Keep an idea for later', usage: ['suggest <skill|tool|agent|subagent|hook> <name> "<why>"'], see: ['ideas'] },
  { name: 'history', now: () => 'undo --list', about: 'What changed in your memory', usage: ['history'], options: [['-n <count>', 'How many changes to show (20)']], see: ['undo'] },
  { name: 'diff', now: () => 'sync --dry-run', about: 'What a sync would change, without changing it', usage: ['diff'], see: ['sync'] },
  { name: 'files', now: () => 'doctor --files', about: 'Everything Friday wrote outside ~/.friday', usage: ['files'], see: ['uninstall'] },
  { name: 'template', now: () => 'edit template', about: 'Print the instructions around your memory', usage: ['template'], options: [['--eject', 'Copy them to ~/.friday/instructions/base.md to make them yours']], see: ['render'] },
  { name: 'init', now: () => 'install', about: 'Only create ~/.friday, without adding it to a harness', usage: ['init'], options: [['--name <name>', 'What to call your AI']], see: ['install'] },
  { name: 'archive', about: 'Bring the copies of your chats up to date', more: '`friday recall` does this by itself.', usage: ['archive'], see: ['recall'] },
  {
    name: 'save-conversation',
    about: 'Keep one chat, word for word',
    usage: ['save-conversation --session', 'save-conversation --file <file>', 'save-conversation -'],
    options: [
      ['--title <title>', 'What it was about'],
      ['--session', 'Copy the session this runs in'],
      ['--file <file>', 'Read it from a file'],
    ],
  },
  { name: 'version', about: 'The version, and where this build came from', usage: ['version'], see: ['update'] },
  {
    name: 'hook',
    about: 'What a harness runs when a session starts or ends',
    usage: ['hook <start|prompt|end|compact> --tool <harness>', 'hook run <name> --tool <harness>'],
    options: [
      ['--tool <harness>', 'The harness that runs it'],
      ['--on <event>', "The harness's own name for the event"],
    ],
  },
  { name: 'mcp', about: 'The MCP server your harnesses start', usage: ['mcp'] },
];

/** Every command there is, listed or not. */
export const COMMANDS: Command[] = [...GROUPS.flatMap((g) => g.commands), ...UNLISTED];

/** What an older command is called now, with what followed it. */
export function nowCalled(name: string, pos: string[]): string | undefined {
  return findCommand(name)?.now?.(pos);
}

/** Options every command takes. */
const EVERYWHERE: Array<[string, string]> = [
  ['-h, --help', 'Help for a command'],
  ['--dry-run', 'Show what would change, without changing it'],
  ['--no-color', 'Plain text (also NO_COLOR=1)'],
  ['--home <folder>', 'Use another folder than ~/.friday (also FRIDAY_HOME)'],
];

export function findCommand(name: string): Command | undefined {
  return COMMANDS.find((c) => c.name === name || c.aliases?.includes(name));
}

/** The option names in a list like `--take-turns, --in-order`, with whether each takes a value. */
function optionNames(options: Command['options'] = []): Array<{ name: string; value: 'none' | 'needed' | 'optional' }> {
  return options.flatMap(([flag]) => {
    const value = / "?</.test(flag) || /^--as /.test(flag) ? 'needed' : / \[/.test(flag) ? 'optional' : 'none';
    return [...flag.matchAll(/--?([a-z][a-z-]*)/g)].map((m) => ({ name: m[1]!, value }) as const);
  });
}

/** Every option a command takes, for reading its arguments. */
export function optionsOf(c: Command | undefined): Map<string, 'none' | 'needed' | 'optional'> {
  // `--from` overrides which tool a note came from; agents and older scripts may pass it anywhere.
  const all = [...optionNames(EVERYWHERE), { name: 'from', value: 'needed' as const }, { name: 'version', value: 'none' as const }, ...optionNames(c?.options)];
  return new Map(all.map((o) => [o.name, o.value]));
}

/** The closest known word to a mistyped one, or nothing when none is close. */
export function closest(word: string, known: string[]): string | undefined {
  // Edits to get from one to the other; two swapped letters count as one.
  const distance = (a: string, b: string) => {
    const d = Array.from({ length: a.length + 1 }, (_x, i) => [i, ...Array<number>(b.length).fill(0)]);
    for (let j = 0; j <= b.length; j++) d[0]![j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
      }
    }
    return d[a.length]![b.length]!;
  };
  const best = known.map((k) => ({ k, d: k.startsWith(word) && word.length > 2 ? 1 : distance(word, k) })).sort((a, b) => a.d - b.d)[0];
  return best && best.d <= Math.max(1, Math.floor(word.length / 3)) ? best.k : undefined;
}

/** `friday --help`: every command, in groups. */
export function overview(ctx: Ctx, version: string): string[] {
  const width = Math.max(...GROUPS.flatMap((g) => g.commands).map((c) => c.name.length));
  return [
    title(ctx, 'Friday', version),
    '  One personal AI across the AI harnesses you already use, with one memory on this computer.',
    '',
    style(ctx, 'bold', 'Usage'),
    '  friday <command> [options]',
    ...GROUPS.flatMap((g) => ['', style(ctx, 'bold', g.name), ...g.commands.map((c) => `  ${style(ctx, 'cyan', c.name)}${' '.repeat(width - c.name.length + 3)}${c.about}`)]),
    '',
    style(ctx, 'bold', 'Options'),
    ...rows(ctx, EVERYWHERE, { width }),
    '',
    'Things you add all take the same words: list, show, add, update and remove, like `friday harness add`.',
    'Help for one command: `friday <command> --help`',
    'New here? Start with `friday install`',
  ];
}

/** `friday <command> --help`. */
export function page(ctx: Ctx, c: Command): string[] {
  const out = [title(ctx, `friday ${c.name}`), `  ${c.about}`];
  if (c.more) out.push('', `  ${c.more}`);
  const section = (name: string, lines: string[]) => {
    if (lines.length) out.push('', style(ctx, 'bold', name), ...lines);
  };
  const two = (items: Array<[string, string]>) => {
    const width = Math.max(...items.map(([a]) => a.length));
    return items.map(([a, b]) => `  ${style(ctx, 'cyan', a)}${' '.repeat(width - a.length + 3)}${b}`.trimEnd());
  };
  section('Usage', c.usage.map((u) => `  friday ${u}`));
  section('Commands', c.parts ? two(c.parts) : []);
  section('Options', c.options ? two(c.options) : []);
  section('Examples', c.examples ? two(c.examples.map(([e, about]) => [`friday ${e}`, about])) : []);
  const today = c.now?.([]);
  if (today) out.push('', `This is \`friday ${today}\` now. The old name keeps working.`);
  if (c.aliases?.length) out.push('', `Also: ${c.aliases.map((a) => `friday ${a}`).join(', ')}`);
  if (c.see?.length) out.push('', `See also: ${c.see.map((s) => `\`friday ${s}\``).join(', ')}`);
  return out;
}

