import type { PathSpec } from '../lib/context.js';
import type { HarnessSpec, TranscriptInput } from './types.js';

/**
 * Built-in harnesses, in priority order: Devin, Copilot, Codex, Claude Code, then the ones shown only where they are used.
 * Every path was checked against official docs and the shipped CLIs (see docs/contributing/harness-facts.md);
 * the per-tool overlays follow docs/contributing/prompting.md.
 *
 * Shared skills: Devin, Copilot and Codex all read ~/.agents/skills, so Friday installs skills there
 * once instead of copying them into three tool-specific folders (which would show up as duplicates).
 */
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const vscodeUser = (app: string, folder = ''): PathSpec => {
  const suffix = folder ? `/${folder}` : '';
  return {
    default: `~/.config/${app}/User${suffix}`,
    darwin: `~/Library/Application Support/${app}/User${suffix}`,
    win32: `\${APPDATA:-~/AppData/Roaming}/${app}/User${suffix}`,
  };
};

function vscodeChatSources(app: string): TranscriptInput[] {
  return [
    {
      dir: vscodeUser(app, 'workspaceStorage'),
      match: '\\.jsonl$',
      include: '[\\\\/]chatSessions[\\\\/][^\\\\/]+\\.jsonl$',
      format: 'vscode-chat',
    },
    {
      dir: vscodeUser(app, 'globalStorage/emptyWindowChatSessions'),
      match: '\\.jsonl$',
      format: 'vscode-chat',
    },
    {
      dir: vscodeUser(app, 'profiles'),
      match: '\\.jsonl$',
      include: '[\\\\/](?:workspaceStorage[\\\\/][^\\\\/]+[\\\\/]chatSessions|globalStorage[\\\\/]emptyWindowChatSessions)[\\\\/][^\\\\/]+\\.jsonl$',
      format: 'vscode-chat',
    },
  ];
}

function vscodeLegacyChatSources(app: string): TranscriptInput[] {
  const channel = app === 'Code - Insiders' ? 'insiders' : 'stable';
  return [
    {
      dir: vscodeUser(app, 'workspaceStorage'),
      match: '\\.jsonl$',
      include: '[\\\\/]GitHub\\.copilot-chat[\\\\/]transcripts[\\\\/][^\\\\/]+\\.jsonl$',
      keyNamespace: `vscode-${channel}-legacy`,
    },
    {
      dir: vscodeUser(app, 'profiles'),
      match: '\\.jsonl$',
      include: '[\\\\/]workspaceStorage[\\\\/][^\\\\/]+[\\\\/]GitHub\\.copilot-chat[\\\\/]transcripts[\\\\/][^\\\\/]+\\.jsonl$',
      keyNamespace: `vscode-${channel}-legacy-profile`,
    },
  ];
}

export const BUILTIN_HARNESSES: HarnessSpec[] = [
  {
    id: 'devin',
    name: 'Devin',
    priority: 10,
    detect: {
      paths: [{ default: '~/.config/devin', win32: '${APPDATA:-~/AppData/Roaming}/devin' }, '~/.local/share/devin'],
      bins: ['devin'],
    },
    instructions: {
      mode: 'block',
      path: { default: '~/.config/devin/AGENTS.md', win32: '${APPDATA:-~/AppData/Roaming}/devin/AGENTS.md' },
    },
    skills: { dir: '~/.agents/skills' },
    // devin 3000.16.16: `devin mcp add <NAME> -- <COMMAND> [ARGS...]`, `-s user` → ~/.config/devin/mcp_config.json
    mcp: {
      add: ['devin', 'mcp', 'add', '-s', 'user', '{name}', '--', '{command}'],
      remove: ['devin', 'mcp', 'remove', '-s', 'user', '{name}'],
      config: { default: '~/.config/devin/mcp_config.json', win32: '${APPDATA:-~/AppData/Roaming}/devin/mcp_config.json' },
    },
    // devin 3000.16.16: CLI sessions in SQLite (Devin Desktop and cloud sessions aren't readable here).
    // Location on Windows unverified.
    transcripts: { dir: '~/.local/share/devin/cli', match: '^sessions\\.db$', format: 'devin-sqlite', key: '#(.+)$', session: { match: '#{id}$' } },
    // Global hooks live under "hooks" in config.json, which also holds permissions. Devin has no
    // pre-compaction event (only PostCompaction), and also runs the hooks in ~/.claude/settings.json.
    // Devin's Knowledge and Memory live in its cloud; only rules are on disk.
    import: {
      files: [
        { default: '~/.config/devin/AGENTS.md', win32: '${APPDATA:-~/AppData/Roaming}/devin/AGENTS.md' },
        '~/.devin/global_rules.md',
        '~/.devin/rules/*.md',
      ],
    },
    hooks: {
      format: 'claude',
      file: { default: '~/.config/devin/config.json', win32: '${APPDATA:-~/AppData/Roaming}/devin/config.json' },
      events: { start: 'SessionStart', prompt: 'UserPromptSubmit', end: 'SessionEnd' },
      timeouts: { prompt: 5, end: 10 },
      names: { start: 'SessionStart', prompt: 'UserPromptSubmit', 'pre-tool': 'PreToolUse', 'post-tool': 'PostToolUse', stop: 'Stop', end: 'SessionEnd' },
    },
    // docs.devin.ai/cli/subagents (experimental): personal profiles in ~/.config/devin/agents/<name>.md
    // (%APPDATA%/devin/agents on Windows); the file name is the profile id, front matter description, model, allowed-tools.
    agents: { dir: { default: '~/.config/devin/agents', win32: '${APPDATA:-~/AppData/Roaming}/devin/agents' }, format: 'markdown', ext: '.md' },
    // devin 3000.16.16: `-p` without a prompt reads it from stdin; `--model` takes a model UID or family.
    // Print mode fails in an untrusted folder, and the job runs from a fresh temp folder, so trust is skipped.
    // Its models are listed per account (`devin models list`, needs a login), so none are shipped.
    // Devin on a work Mac, 2026-12-21: `-p` with no prompt no longer reads stdin; it prints usage naming
    // `devin -p --prompt-file prompt.txt`, so the prompt goes in a file.
    headless: {
      argv: ['devin', '-p', '--prompt-file', '{promptFile}', '--permission-mode', 'normal', '--respect-workspace-trust', 'false'],
      model: ['--model', '{model}'],
      // docs.devin.ai/cli and /cli/reference/commands, 2026-12-22. `devin auth status` exists; its exit code isn't documented.
      cli: {
        install: { default: 'curl -fsSL https://cli.devin.ai/install.sh | bash', win32: 'irm https://static.devin.ai/cli/setup.ps1 | iex' },
        note: 'On an enterprise plan, Devin Desktop can add it too: "Install Devin CLI" in its Command Palette.',
        docs: 'https://docs.devin.ai/cli',
        signIn: 'devin auth login',
        // docs.devin.ai/federal/air-gapped/install gives this place below the app; the Mac one also in agent-beacon issue 1732. Not run.
        inside: {
          darwin: ['/Applications/Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin', '~/Applications/Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin'],
          win32: ['${LOCALAPPDATA:-~/AppData/Local}/Programs/Devin/resources/app/extensions/windsurf/devin/bin/devin.exe', '${ProgramFiles:-C:/Program Files}/Devin/resources/app/extensions/windsurf/devin/bin/devin.exe'],
          linux: ['/usr/share/devin/resources/app/extensions/windsurf/devin/bin/devin', '/opt/Devin/resources/app/extensions/windsurf/devin/bin/devin'],
        },
      },
    },
    // docs.devin.ai/cli/reference/commands: `devin models list` (needs a login, so Friday doesn't run it); /model in a session.
    models: { find: 'Run `devin models list` in another terminal, or type /model in a Devin session. A family name like `swe` or `sonnet` means its newest model.' },
    capabilities: { mcp: true, hooks: true, skills: true, headless: true, transcripts: true },
    // Devin's base prompt is short and action-biased ("bias to action, persist until done") and has no
    // cross-session memory, so Devin gets explicit, imperative triggers.
    overlay: [
      '- Apply the Soul and Rules above to every reply (summaries, questions, plans), not only to code.',
      '- You start every session with no memory of earlier ones. When a task touches earlier work, run `recall` first. Before you finish, `remember` decisions made and anything left open.',
      '- When a skill fits (the `/friday-*` skills or ones the user taught), use it instead of improvising.',
      "- Friday reads Devin CLI sessions itself, but not Devin Desktop or cloud sessions. Outside the CLI, when a session settles decisions worth keeping, save it with `save-conversation` (the `friday-save-conversation` skill) before you finish.",
    ].join('\n'),
    sources: [
      'https://docs.devin.ai/cli/extensibility/rules.md',
      'https://docs.devin.ai/cli/extensibility/skills/overview.md',
      'devin 3000.16.16: `devin rules list` shows the global AGENTS.md as always-on; `devin skills list` shows ~/.agents/skills',
    ],
    notes: [
      'Same config for Devin CLI and Devin Local (desktop).',
      'Devin also reads ~/.claude/CLAUDE.md, but not ~/.claude/rules, so it never gets the rules for Claude Code as well.',
      "Devin's session history lives in its cloud, not in local files Friday can search. To keep a session, ask Devin to run /friday-save-conversation.",
    ],
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    priority: 20,
    detect: {
      paths: [
        '${COPILOT_HOME:-~/.copilot}',
        vscodeUser('Code'),
        vscodeUser('Code - Insiders'),
      ],
      bins: ['copilot', 'code', 'code-insiders'],
    },
    instructions: {
      mode: 'file',
      path: '${COPILOT_HOME:-~/.copilot}/instructions/friday.instructions.md',
      frontmatter: '---\nname: friday\ndescription: "Friday: your personal AI identity, user profile, rules and memory"\napplyTo: "**"\n---\n',
    },
    skills: { dir: '~/.agents/skills' },
    // copilot 1.0.122: commands see COPILOT_AGENT_SESSION_ID, the session-state folder name.
    transcripts: {
      dir: '${COPILOT_HOME:-~/.copilot}/session-state',
      match: '^events\\.jsonl$',
      key: '([^\\\\/]+)[\\\\/]events\\.jsonl$',
      session: { env: 'COPILOT_AGENT_SESSION_ID', match: '[\\\\/]{id}[\\\\/]events\\.jsonl$' },
      sources: [
        ...vscodeChatSources('Code'),
        ...vscodeLegacyChatSources('Code'),
        ...vscodeChatSources('Code - Insiders'),
        ...vscodeLegacyChatSources('Code - Insiders'),
      ],
    },
    // copilot 1.0.123 (`copilot help hooks`): every *.json in ~/.copilot/hooks runs in every repository,
    // so Friday owns friday.json there. Only userPromptSubmitted and postToolUse can add context, so no start hook.
    // Copilot Memory is kept on GitHub, not on disk; personal instructions are.
    import: {
      files: ['${COPILOT_HOME:-~/.copilot}/copilot-instructions.md', '${COPILOT_HOME:-~/.copilot}/instructions/*.instructions.md'],
    },
    hooks: {
      format: 'copilot',
      file: '${COPILOT_HOME:-~/.copilot}/hooks/friday.json',
      // No start event that adds context (docs list additionalContext on userPromptSubmitted and
      // postToolUse), so the first prompt of a session stands in for it; later prompts only bring in topics
      // they name, so `start` here does `prompt`'s work too.
      events: { start: 'userPromptSubmitted', end: 'sessionEnd', compact: 'preCompact' },
      // VS Code's Local harness (the default "Local" session target) runs these hooks too, but its UserPromptSubmit
      // can't add context; its SessionStart can, through hookSpecificOutput (code.visualstudio.com hooks reference).
      alsoStart: { event: 'sessionStart', hookEventName: 'SessionStart' },
      timeouts: { start: 5 },
      names: { start: 'sessionStart', prompt: 'userPromptSubmitted', 'pre-tool': 'preToolUse', 'post-tool': 'postToolUse', stop: 'agentStop', end: 'sessionEnd', compact: 'preCompact' },
    },
    // copilot 1.0.126 (`copilot help agents`): personal custom agents in ~/.copilot/agents/<name>.agent.md; the file
    // name is what /agent takes, `description` is required, and unknown front matter fields are warned about.
    agents: { dir: '${COPILOT_HOME:-~/.copilot}/agents', format: 'markdown', ext: '.agent.md' },
    // Copilot CLI 1.0.121: `copilot mcp add <name> -- <command> [args...]` → ~/.copilot/mcp-config.json (user config)
    mcp: {
      add: ['copilot', 'mcp', 'add', '{name}', '--', '{command}'],
      remove: ['copilot', 'mcp', 'remove', '{name}'],
      config: '${COPILOT_HOME:-~/.copilot}/mcp-config.json',
    },
    // copilot 1.0.123: `-p` takes the prompt as an argument; `--model auto` (or `fusion`) lets Copilot route
    // each request, `--auto-tier` picks the routing profile; `--reasoning-effort` sets effort. The model list
    // is printed by `copilot help config` with no login. Custom instructions are off, so the run sees only the prompt.
    headless: {
      // `--available-tools none` names a tool that doesn't exist, so none is offered (run, 1.0.30 and 1.0.129).
      argv: ['copilot', '-p', '{prompt}', '-s', '--no-custom-instructions', '--disable-builtin-mcps', '--available-tools', 'none', '--no-auto-update'],
      model: ['--model', '{model}'],
      effort: ['--reasoning-effort', '{effort}'],
      tier: ['--auto-tier', '{tier}'],
      // 2026-12-21, Copilot's own error on a work Mac: "The `efficiency` Auto profile is no longer available.
      // Set --auto-tier to balance or intelligence." (`copilot help config` 1.0.129 still lists it.)
      recommended: { model: 'fusion', tier: 'balance' },
      // docs.github.com "Installing GitHub Copilot CLI", 2026-12-22; `copilot login --help` (1.0.129). No command says whether it's signed in.
      cli: {
        install: { default: 'curl -fsSL https://gh.io/copilot-install | bash', win32: 'winget install GitHub.Copilot' },
        docs: 'https://github.com/github/copilot-cli',
        signIn: 'copilot login',
      },
    },
    // code.visualstudio.com/docs/agents/run/automations: `configureAutomation` in a chat; `chat.automations.enabled`, on by default.
    // VS Code's own `copilot` command only installs the CLI when it is first used, so it isn't one inside the app.
    schedule: {
      app: 'VS Code',
      here: { darwin: ['~/Library/Application Support/Code', '~/Library/Application Support/Code - Insiders'], win32: ['${APPDATA:-~/AppData/Roaming}/Code', '${APPDATA:-~/AppData/Roaming}/Code - Insiders'], linux: ['~/.config/Code', '~/.config/Code - Insiders'] },
      where: 'in agent mode',
    },
    models: {
      discover: { argv: ['copilot', 'help', 'config'], format: 'copilot-config-help' },
      find: 'Run `copilot help config` in another terminal and look under `model`, or type /model in a Copilot CLI session.',
      known: [
        {
          id: 'fusion',
          name: 'Copilot Fusion (Auto)',
          router: true,
          tiers: ['balance', 'intelligence'],
          note: 'Copilot picks the model per request; balance is the cheapest profile (efficiency was retired in Dec 2026)',
        },
      ],
    },
    capabilities: { mcp: true, hooks: true, skills: true, headless: true, transcripts: true },
    // Copilot already has a large system prompt and its own memory; keep the overlay short and about the overlap.
    overlay: [
      "- Copilot's own memory stays inside Copilot. Also save anything the user would want in their other harnesses with `remember`.",
      "- In a cloud or remote session where the memory commands aren't available, skip them silently.",
    ].join('\n'),
    sources: [
      'copilot help config (Copilot CLI 1.0.121): "copilot-instructions.md and instructions/*.instructions.md: personal custom instructions"',
      'copilot skill --help: "Personal ~/.copilot/skills/ or ~/.agents/skills/"',
      'https://github.com/microsoft/vscode-docs/blob/main/docs/agents/reference/custom-instructions-reference.md',
      'https://docs.github.com/en/copilot/concepts/copilot-surfaces/github-copilot-app',
    ],
    notes: [
      'This one covers VS Code agent mode, Copilot CLI and the GitHub Copilot app: they share the Copilot runtime and ~/.copilot.',
      'The Copilot app also has its own "App instructions" field in its settings. Leave it empty or keep it short so it does not repeat Friday.',
      'Friday never writes .github/copilot-instructions.md: that file lives in the repo and would be committed.',
    ],
  },
  {
    id: 'codex',
    name: 'Codex',
    priority: 30,
    detect: {
      // Sessions, not the folder: other harnesses create ~/.codex (VS Code's Codex integration on a work Mac with no Codex).
      paths: ['${CODEX_HOME:-~/.codex}/sessions'],
      bins: ['codex'],
    },
    instructions: {
      mode: 'block',
      path: '${CODEX_HOME:-~/.codex}/AGENTS.md',
      // "Codex reads AGENTS.override.md if it exists. Otherwise, Codex reads AGENTS.md."
      preferExisting: ['${CODEX_HOME:-~/.codex}/AGENTS.override.md'],
      maxBytes: 32 * 1024,
    },
    skills: { dir: '~/.agents/skills' },
    // workspace-write sandbox: everything outside the workspace is read-only, ~/.friday included.
    // codex 0.171: commands see CODEX_THREAD_ID; a thread is rollout-<time>-<id>.jsonl plus continuation
    // files rollout-<time>-<id>_<page>.jsonl that don't repeat earlier turns.
    transcripts: {
      dir: '${CODEX_HOME:-~/.codex}/sessions',
      match: '^rollout-.*\\.jsonl$',
      key: '-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:_[0-9a-f-]+)?\\.jsonl$',
      session: { env: 'CODEX_THREAD_ID', match: '-{id}(_[0-9a-f-]+)?\\.jsonl$' },
    },
    // codex 0.174: `codex mcp add <NAME> -- <COMMAND>...` → [mcp_servers.<NAME>] in config.toml
    mcp: {
      add: ['codex', 'mcp', 'add', '{name}', '--', '{command}'],
      remove: ['codex', 'mcp', 'remove', '{name}'],
      config: '${CODEX_HOME:-~/.codex}/config.toml',
    },
    sandbox: { format: 'codex-toml', config: '${CODEX_HOME:-~/.codex}/config.toml' },
    // codex 0.174: hooks are on by default (`codex features list`); SessionEnd is capped at 3 seconds,
    // and a new or changed hook runs only after the user trusts it in /hooks.
    // codex 0.174: `exec` reads the prompt from stdin when none is given; -o writes the last message.
    headless: {
      // The chats it reads must not talk it into anything: no Friday, no shell, no web search. An older version ignores a
      // setting it doesn't know. Codex refuses `enabled` for a server without a command, so one is given (run, 0.132 to 0.180).
      argv: [
        'codex', 'exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '--color', 'never', '-o', '{out}',
        '-c', 'mcp_servers.friday.command="friday"', '-c', 'mcp_servers.friday.enabled=false', '-c', 'features.shell_tool=false', '-c', 'web_search="disabled"',
      ],
      model: ['-m', '{model}'],
      effort: ['-c', 'model_reasoning_effort={effort}'],
      recommended: { model: 'gpt-6-luna', effort: 'low' },
      // README of @openai/codex 0.179.0; `codex login status` exits 1 when not logged in (run, 0.179.0).
      cli: {
        install: { default: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', win32: 'irm https://chatgpt.com/codex/install.ps1 | iex' },
        docs: 'https://github.com/openai/codex#readme',
        signIn: 'codex login',
        signedIn: ['login', 'status'],
        // The ChatGPT app, codex-host issue 395: moved in 26.924, so both. Not run.
        inside: {
          darwin: [
            '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex',
            '/Applications/ChatGPT.app/Contents/Resources/codex',
            '/Applications/Codex.app/Contents/Resources/codex-cli/bin/codex',
            '/Applications/Codex.app/Contents/Resources/codex',
          ],
        },
      },
    },
    // learn.chatgpt.com/docs/automations: made in a chat, runs on this computer while the app is open.
    schedule: { app: 'the ChatGPT app', here: { darwin: ['/Applications/ChatGPT.app', '/Applications/Codex.app'] } },
    // codex 0.174: `codex debug models` prints the catalog (context, effort levels) as JSON, no login needed.
    models: {
      discover: { argv: ['codex', 'debug', 'models'], format: 'codex-catalog' },
      find: 'Run `codex debug models` in another terminal, or type /model in a Codex session.',
    },
    // Local memories (off by default in Codex) live in memories/ or, in newer homes, memories_v2/.
    import: {
      files: [
        '${CODEX_HOME:-~/.codex}/AGENTS.md',
        '${CODEX_HOME:-~/.codex}/AGENTS.override.md',
        '${CODEX_HOME:-~/.codex}/memories/**/*.md',
        '${CODEX_HOME:-~/.codex}/memories_v2/**/*.md',
      ],
    },
    hooks: {
      format: 'claude',
      file: '${CODEX_HOME:-~/.codex}/hooks.json',
      events: { start: 'SessionStart', prompt: 'UserPromptSubmit', end: 'SessionEnd', compact: 'PreCompact' },
      timeouts: { prompt: 5, end: 3 },
      names: { start: 'SessionStart', prompt: 'UserPromptSubmit', 'pre-tool': 'PreToolUse', 'post-tool': 'PostToolUse', stop: 'Stop', end: 'SessionEnd', compact: 'PreCompact' },
      notice: "Codex runs new hooks only once you trust them: open Codex and approve Friday's in /hooks.",
    },
    // learn.chatgpt.com/docs/agent-configuration/subagents: personal agents are TOML files in ~/.codex/agents/ with
    // name, description and developer_instructions (CODEX_HOME assumed to move it, like config.toml; unverified).
    agents: { dir: '${CODEX_HOME:-~/.codex}/agents', format: 'toml', ext: '.toml', nameField: true },
    capabilities: { mcp: true, hooks: true, skills: true, headless: true, transcripts: true },
    // Codex guide: "less is more"; don't prompt for plans, preambles or status updates (can stop runs early).
    // Codex also has its own personality setting and way of running tasks, so the Soul is scoped to the rest.
    overlay: "- The Soul says what you're here for and how you come across to the user. Keep Codex's own working style for how you run tasks.",
    sources: [
      'https://learn.chatgpt.com/docs/agent-configuration/agents-md.md',
      'https://learn.chatgpt.com/docs/build-skills.md ($HOME/.agents/skills)',
      'https://developers.openai.com/cookbook/examples/gpt-5/codex_prompting_guide.md',
    ],
    notes: [
      'Codex caps combined AGENTS.md content at 32 KiB (project_doc_max_bytes), global file included.',
      "Install adds ~/.friday to [sandbox_workspace_write].writable_roots in config.toml so Codex can save memory. With permission profiles (default_permissions), Friday prints the line to add instead.",
    ],
  },
  {
    id: 'claude',
    name: 'Claude Code',
    priority: 40,
    detect: {
      // Its transcripts, not the folder: VS Code and Devin read ~/.claude, so it can exist with no Claude Code.
      paths: ['${CLAUDE_CONFIG_DIR:-~/.claude}/projects'],
      bins: ['claude'],
    },
    instructions: {
      mode: 'file',
      path: '${CLAUDE_CONFIG_DIR:-~/.claude}/rules/friday.md',
      // Claude Code resolves @imports in user memory without prompting, so memory files load live.
      imports: { syntax: '@{path}' },
    },
    skills: { dir: '${CLAUDE_CONFIG_DIR:-~/.claude}/skills' },
    // claude 2.1.337: subagent threads live in projects/<slug>/<session>/subagents/agent-*.jsonl; commands
    // see CLAUDE_CODE_SESSION_ID, the main transcript's file name.
    transcripts: {
      dir: '${CLAUDE_CONFIG_DIR:-~/.claude}/projects',
      match: '\\.jsonl$',
      exclude: '[\\\\/]subagents[\\\\/]',
      session: { env: 'CLAUDE_CODE_SESSION_ID', match: '[\\\\/]{id}\\.jsonl$' },
    },
    // SessionEnd gets 1.5 seconds unless a hook asks for more, so the capture hook sets its own timeout.
    // claude 2.1.339: -p reads the prompt from stdin; --tools "" turns every tool off.
    // claude 2.1.340: `--model` takes an alias (haiku, sonnet, opus, fable) or a full name; `--effort` low…max.
    headless: {
      // `--safe-mode` leaves out every MCP server. `--strict-mcp-config` did too, but Claude Code refuses it where a company
      // manages the servers. Before 2.1.169 there is no safe mode (run, 2.1.168, 2.1.169 and 2.1.357).
      argv: ['claude', '-p', '--no-session-persistence', '--tools', '', '--safe-mode', '--output-format', 'text'],
      older: { says: "unknown option '--safe-mode'", argv: ['claude', '-p', '--no-session-persistence', '--tools', '', '--strict-mcp-config', '--output-format', 'text'] },
      model: ['--model', '{model}'],
      effort: ['--effort', '{effort}'],
      recommended: { model: 'haiku', effort: 'low' },
      // code.claude.com/docs/en/troubleshoot-install, 2026-12-22; `claude auth status` exits 1 when not logged in (run).
      cli: {
        install: { default: 'curl -fsSL https://claude.ai/install.sh | bash', win32: 'irm https://claude.ai/install.ps1 | iex' },
        docs: 'https://code.claude.com/docs/en/setup',
        signIn: 'claude auth login',
        signedIn: ['auth', 'status'],
        // code.claude.com/docs/en/vs-code: the extension has its own copy and shares the sign-in. The folder isn't documented. Not run.
        inside: {
          darwin: ['~/.vscode/extensions/anthropic.claude-code-*/resources/native-binary/claude', '~/.vscode-insiders/extensions/anthropic.claude-code-*/resources/native-binary/claude'],
          win32: ['~/.vscode/extensions/anthropic.claude-code-*/resources/native-binary/claude.exe', '~/.vscode-insiders/extensions/anthropic.claude-code-*/resources/native-binary/claude.exe'],
          linux: ['~/.vscode/extensions/anthropic.claude-code-*/resources/native-binary/claude', '~/.vscode-insiders/extensions/anthropic.claude-code-*/resources/native-binary/claude'],
        },
      },
    },
    // code.claude.com/docs/en/desktop-scheduled-tasks: asked for in a local session, runs while the app is open, and one missed run is made up.
    schedule: {
      app: 'Claude Desktop',
      here: { darwin: ['/Applications/Claude.app', '~/Applications/Claude.app'], win32: ['${LOCALAPPDATA:-~/AppData/Local}/AnthropicClaude', '${LOCALAPPDATA:-~/AppData/Local}/Claude'] },
      where: 'in the Code tab, with Local picked',
    },
    // Claude Code has no command that lists models; these are the aliases it takes, at API list prices.
    models: {
      find: 'Type /model in a Claude Code session. `haiku`, `sonnet` and `opus` always mean the newest of each.',
      known: [
        { id: 'haiku', name: 'Claude Haiku 5.5', context: 1_000_000, efforts: CLAUDE_EFFORTS, defaultEffort: 'medium', price: { input: 0.1, output: 0.5 }, note: 'prompts up to 100K tokens; $0.50 / $2.50 beyond' },
        { id: 'sonnet', name: 'Claude Sonnet 5.5', context: 1_000_000, efforts: CLAUDE_EFFORTS, defaultEffort: 'high', price: { input: 2, output: 10 } },
        { id: 'opus', name: 'Claude Opus 5.5', context: 1_000_000, efforts: CLAUDE_EFFORTS, defaultEffort: 'medium', price: { input: 4, output: 20 } },
        { id: 'fable', name: 'Claude Fable 5.2', context: 1_000_000, efforts: CLAUDE_EFFORTS, defaultEffort: 'high', price: { input: 8, output: 40 } },
      ],
    },
    // Auto memory is per project: projects/<project>/memory/*.md.
    import: {
      files: [
        '${CLAUDE_CONFIG_DIR:-~/.claude}/CLAUDE.md',
        '${CLAUDE_CONFIG_DIR:-~/.claude}/rules/*.md',
        '${CLAUDE_CONFIG_DIR:-~/.claude}/projects/*/memory/*.md',
      ],
    },
    hooks: {
      format: 'claude',
      file: '${CLAUDE_CONFIG_DIR:-~/.claude}/settings.json',
      events: { start: 'SessionStart', prompt: 'UserPromptSubmit', end: 'SessionEnd', compact: 'PreCompact' },
      timeouts: { prompt: 5, end: 10 },
      names: { start: 'SessionStart', prompt: 'UserPromptSubmit', 'pre-tool': 'PreToolUse', 'post-tool': 'PostToolUse', stop: 'Stop', end: 'SessionEnd', compact: 'PreCompact' },
    },
    // code.claude.com/docs/en/sub-agents: user subagents in ~/.claude/agents/ (read recursively), front matter
    // name and description required, tools and model optional.
    agents: { dir: '${CLAUDE_CONFIG_DIR:-~/.claude}/agents', format: 'markdown', ext: '.md', nameField: true },
    // claude 2.1: `claude mcp add --scope user <name> -- <command> [args...]` → ~/.claude.json, which also
    // holds live per-project state, so it's never restored from a backup.
    mcp: {
      add: ['claude', 'mcp', 'add', '--scope', 'user', '{name}', '--', '{command}'],
      remove: ['claude', 'mcp', 'remove', '--scope', 'user', '{name}'],
      config: '${CLAUDE_CONFIG_DIR:-~}/.claude.json',
      backup: false,
    },
    capabilities: { mcp: true, hooks: true, skills: true, headless: true, transcripts: true },
    overlay: "- Claude Code's auto memory is per-project and only Claude sees it. Also save anything the user would want in their other harnesses with `remember`.",
    sources: ['https://code.claude.com/docs/en/memory', 'https://code.claude.com/docs/en/skills'],
    notes: ['Uses ~/.claude/rules/ so your ~/.claude/CLAUDE.md stays untouched, and imports ~/.friday files live.'],
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    priority: 50,
    onlyIfHere: true,
    // ~/.gemini alone can be Antigravity's; Gemini CLI writes projects.json there on its first run.
    detect: { paths: ['${GEMINI_CLI_HOME:-~}/.gemini/projects.json'], bins: ['gemini'], env: 'GEMINI_CLI' },
    instructions: { mode: 'block', path: '${GEMINI_CLI_HOME:-~}/.gemini/GEMINI.md' },
    skills: { dir: '~/.agents/skills' },
    mcp: {
      add: ['gemini', 'mcp', 'add', '-s', 'user', '{name}', '{command}'],
      remove: ['gemini', 'mcp', 'remove', '-s', 'user', '{name}'],
      config: '${GEMINI_CLI_HOME:-~}/.gemini/settings.json',
    },
    // One file per session, `session-<time>-<first 8 of the id>.jsonl`; the project's folder is in .project_root beside chats/.
    transcripts: {
      dir: '${GEMINI_CLI_HOME:-~}/.gemini/tmp',
      match: '^session-.*\\.jsonl$',
      include: '[\\\\/]chats[\\\\/]session-[^\\\\/]+\\.jsonl$',
      key: '-([0-9a-f]{8})\\.jsonl$',
      session: { match: '-{id8}\\.jsonl$' },
    },
    // Shipped docs, hooks/reference.md: Claude's shape with its own event names, timeouts in milliseconds.
    hooks: {
      format: 'claude',
      file: '${GEMINI_CLI_HOME:-~}/.gemini/settings.json',
      events: { start: 'SessionStart', prompt: 'BeforeAgent', end: 'SessionEnd', compact: 'PreCompress' },
      timeouts: { prompt: 5, end: 10 },
      unit: 'ms',
      names: { start: 'SessionStart', prompt: 'BeforeAgent', 'pre-tool': 'BeforeTool', 'post-tool': 'AfterTool', stop: 'AfterAgent', end: 'SessionEnd', compact: 'PreCompress' },
    },
    agents: { dir: '${GEMINI_CLI_HOME:-~}/.gemini/agents', format: 'markdown', ext: '.md', nameField: true },
    import: { files: ['${GEMINI_CLI_HOME:-~}/.gemini/GEMINI.md'] },
    // No terminal and a prompt on stdin is headless mode. Plan mode only reads.
    headless: {
      argv: ['gemini', '--skip-trust', '--approval-mode', 'plan', '-e', 'none', '--allowed-mcp-server-names', 'none'],
      model: ['-m', '{model}'],
      cli: { install: 'npm install -g @google/gemini-cli', docs: 'https://github.com/google-gemini/gemini-cli#readme', signIn: 'gemini' },
    },
    models: { find: 'Run `gemini --list-models` in another terminal, or type /model in a Gemini session.' },
    capabilities: { mcp: true, hooks: true, skills: true, headless: true, transcripts: true },
    sources: ['gemini 0.74.1 run against a stand-in model: the block, the start notes and the hook context reach the request', 'its shipped docs: hooks/reference.md, cli/skills.md, core/subagents.md, cli/headless.md, reference/configuration.md'],
    notes: [
      'Shares its instruction file with Antigravity: Friday keeps one part in it for both.',
      'Since 2026-06-18 it needs a Gemini Code Assist Standard or Enterprise license or a paid API key; free, Google AI Pro and Ultra accounts moved to Antigravity CLI.',
    ],
  },
  {
    // The app, the editor and the command `agy` share everything here but their chats. From Google's docs and a run of
    // their engine on its own; docs/contributing/harness-facts.md says which part is from where.
    id: 'antigravity',
    name: 'Antigravity',
    priority: 49,
    onlyIfHere: true,
    detect: { paths: ['~/.gemini/antigravity-cli', '~/.gemini/antigravity', '~/.gemini/antigravity-ide'], bins: ['agy'], env: 'ANTIGRAVITY_AGENT' },
    // The file Gemini CLI reads too. Each file is cut at 24,000 bytes.
    instructions: { mode: 'block', path: '~/.gemini/GEMINI.md', maxBytes: 24_000 },
    skills: { dir: '~/.agents/skills' },
    mcp: { add: ['agy', 'mcp', 'add', '{name}', '--', '{command}'], remove: ['agy', 'mcp', 'remove', '{name}'], config: '~/.gemini/config/mcp_config.json' },
    // A line names no folder except on a command it ran. transcript.jsonl cuts long messages; the one beside it doesn't.
    transcripts: {
      dir: '~/.gemini/antigravity-cli/brain',
      match: '^transcript\\.jsonl$',
      uncut: 'transcript_full.jsonl',
      key: '[\\\\/]brain[\\\\/]([^\\\\/]+)[\\\\/]',
      folder: 'hook',
      session: { env: 'ANTIGRAVITY_CONVERSATION_ID', match: '[\\\\/]brain[\\\\/]{id}[\\\\/]' },
      sources: [
        { dir: '~/.gemini/antigravity/brain', match: '^transcript\\.jsonl$', uncut: 'transcript_full.jsonl', key: '[\\\\/]brain[\\\\/]([^\\\\/]+)[\\\\/]' },
        // An upgraded editor can keep copies of the app's chats, so these never join one of those.
        { dir: '~/.gemini/antigravity-ide/brain', match: '^transcript\\.jsonl$', uncut: 'transcript_full.jsonl', key: '[\\\\/]brain[\\\\/]([^\\\\/]+)[\\\\/]', keyNamespace: 'editor' },
      ],
    },
    // No event says that a chat is over; Friday reads its chats before each search and in its background rounds.
    hooks: {
      format: 'antigravity',
      file: '~/.gemini/config/hooks.json',
      events: { start: 'SessionStart', prompt: 'PreInvocation' },
      timeouts: { start: 10, prompt: 5 },
      names: { start: 'SessionStart', 'pre-tool': 'PreToolUse', 'post-tool': 'PostToolUse', stop: 'Stop' },
    },
    // Without `tools` a subagent can only read. Google's own guide for bringing one over from Claude Code gives it these.
    agents: {
      dir: '~/.gemini/config/agents',
      format: 'markdown',
      ext: '.md',
      nameField: true,
      defaults: { subagent: 'true', mainAgent: 'false', tools: '[read_file, edit_file, write_file, run_command, manage_task, search_web]' },
    },
    import: { files: ['~/.gemini/GEMINI.md', '~/.gemini/AGENTS.md', '~/.gemini/config/AGENTS.md', '~/.gemini/config/GEMINI.md', '~/.gemini/config/rules/*.md'] },
    // Its chats don't tell Friday's own background runs from the user's, so it does none.
    capabilities: { mcp: true, hooks: true, skills: true, headless: false, transcripts: true },
    sources: ['https://antigravity.google/docs/customization-discovery/', 'https://antigravity.google/docs/rules', 'https://antigravity.google/docs/hooks', 'https://antigravity.google/docs/mcp', 'https://antigravity.google/docs/subagents', 'its engine run against a stand-in model, from google-antigravity 0.1.24 on PyPI: instructions, skills, MCP, chats, subagent chats and what a command sees'],
    notes: ['Its engine has been run; the command agy, the app and the editor have not. Hooks are from its docs.', "Shares its instruction file with Gemini CLI: Friday keeps one part in it for both."],
  },
  {
    id: 'opencode',
    name: 'opencode',
    priority: 51,
    onlyIfHere: true,
    detect: { paths: ['${XDG_DATA_HOME:-~/.local/share}/opencode/opencode.db'], bins: ['opencode'], env: 'OPENCODE' },
    instructions: { mode: 'block', path: '${XDG_CONFIG_HOME:-~/.config}/opencode/AGENTS.md' },
    skills: { dir: '~/.agents/skills' },
    agents: { dir: '${XDG_CONFIG_HOME:-~/.config}/opencode/agents', format: 'markdown', ext: '.md' },
    import: { files: ['${XDG_CONFIG_HOME:-~/.config}/opencode/AGENTS.md'] },
    // `opencode mcp add` writes a server and nothing takes it out again, its hooks are JavaScript plugins, and its chats
    // are in a database of its own: the AI there uses Friday from the terminal, and saves a chat worth keeping itself.
    capabilities: { mcp: false, hooks: false, skills: true, headless: false, transcripts: false },
    overlay: "- Friday can't read opencode's chats or add notes to them by itself. Run `recall` first when a task touches earlier work, and when a session settles something worth keeping, save it with the `friday-save-conversation` skill before you finish.",
    sources: ['opencode 1.19.6 run against a stand-in model: the block reaches the request; `opencode debug skill` lists ~/.agents/skills'],
  },
];
