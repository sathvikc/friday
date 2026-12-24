import type { PathSpec, PerOs } from '../lib/context.js';

/**
 * What Friday can know about a harness. A new need of one is a new field here, never a check on its name.
 */

export type HookEvent = 'start' | 'prompt' | 'end' | 'compact';

/** Events a user's own hook (`~/.friday/hooks/<name>/HOOK.md`) can run on, named the same in every harness. */
export type UserHookEvent = 'start' | 'prompt' | 'pre-tool' | 'post-tool' | 'stop' | 'end' | 'compact';

export interface Capabilities {
  /** Can register a Friday MCP server. */
  mcp: boolean;
  /** Has lifecycle hooks (session start/end) Friday can use to inject and capture. */
  hooks: boolean;
  /** Reads SKILL.md skills. */
  skills: boolean;
  /** Can run without a terminal, for background work. */
  headless: boolean;
  /** Keeps local transcripts Friday can mine. */
  transcripts: boolean;
}

/** One model a tool can run. Everything but `id` is optional: discovery fills what it can. */
export interface ModelInfo {
  /** What the tool's model flag takes (an alias or a full name). */
  id: string;
  name?: string;
  /** Context window in tokens. */
  context?: number;
  efforts?: string[];
  defaultEffort?: string;
  /** For a router (Copilot Auto / Fusion): the routing profiles it takes. */
  tiers?: string[];
  router?: boolean;
  /** USD per million tokens, when the tool bills per token. Optional: subscriptions don't. */
  price?: { input: number; output: number };
  note?: string;
}

export interface TranscriptInput {
  dir: PathSpec;
  match: string;
  /** A regex on the full path for files that aren't the user's conversations. */
  exclude?: string;
  /** A regex on the full path for files under `dir` that are in scope. */
  include?: string;
  key?: string;
  /** Namespaces file identities when session IDs can overlap across distinct local transcript sources. */
  keyNamespace?: string;
  /** A file beside each one with the same chat in full, for a harness that cuts long messages in the first. Read instead where it is there. */
  uncut?: string;
  /** `hook`: its chats don't say which folder they were in, so Friday keeps it when a hook does. */
  folder?: 'hook';
  format?: 'jsonl' | 'devin-sqlite' | 'vscode-chat' | 'script';
}

/**
 * A harness is pure data, so new ones can be added without code: drop a JSON file with this shape into
 * ~/.friday/harnesses/. The built-in ones use exactly the same format.
 */
export interface HarnessSpec {
  id: string;
  name: string;
  /** The file it was read from, for one of the user's own. Friday fills it in. */
  file?: string;
  /** Lower installs first and wins ties. */
  priority?: number;
  /** `env`: a variable the tool sets for the commands it runs, so a note says where it came from. */
  detect: { paths?: PathSpec[]; bins?: string[]; env?: string };
  /** Shown in lists and in setup only when it is on this computer or already picked, so the list stays short. */
  onlyIfHere?: boolean;
  instructions: {
    /**
     * block: Friday manages a marked block inside a shared file (prepended if the file exists).
     * file:  Friday owns a dedicated file (preferred: never touches the user's own files).
     */
    mode: 'block' | 'file';
    path: PathSpec;
    /** If any of these exist and are non-empty, write there instead (e.g. Codex's AGENTS.override.md). */
    preferExisting?: PathSpec[];
    /** Raw text placed before the block in file mode (e.g. YAML frontmatter). */
    frontmatter?: string;
    /** Warn in `doctor` when the rendered file exceeds this many bytes. */
    maxBytes?: number;
    /**
     * The tool resolves file imports itself (Claude Code: `@path`). Memory files are then imported
     * live instead of inlined, so hand edits in ~/.friday apply without `friday sync`.
     * `{path}` is replaced with each file's path.
     */
    imports?: { syntax: string };
  };
  skills?: { dir: PathSpec };
  /**
   * A small script of the user's own for chats and hooks in a format Friday doesn't know (`format: "script"`), as the
   * words that start it. `./` is the folder of this file. What it is asked and prints is in script.ts.
   */
  script?: string[];
  /**
   * Where the tool keeps local session transcripts. `match` is a regex for file names under `dir`
   * (searched recursively); `include` and `exclude` are regexes on the full path. `sources` adds
   * other locations and formats for the same tool.
   * `session` finds one session's transcript by its id: `match` is a regex on the full path where
   * `{id}` is the id; `env` is the variable the tool sets to that id in commands it runs
   * (`save-conversation --session`). Hooks get the id from their input instead, so `env` is optional.
   * `{id8}` is its first 8 characters, for a tool that shortens it in the file's name.
   * Several matching files are one session continued across files, read in path order.
   * `key`: regex on the full path whose first group names the conversation, so files that continue one
   * session archive together (default: the file name without extension).
   * `format`: `jsonl` (default) is one transcript per file; `devin-sqlite` is Devin CLI's session
   * database; `vscode-chat` reads user messages and visible responses from VS Code's initial snapshot;
   * `script` asks this harness's `script`, and takes none of the other fields but `session.env`.
   */
  transcripts?: TranscriptInput & {
    sources?: TranscriptInput[];
    session?: { env?: string; match?: string };
  };
  /**
   * Register Friday's MCP server (`friday mcp`) through the tool's own CLI. Argument lists:
   * `{name}` becomes the server name ("friday"), `{command}` expands to the server command and its
   * arguments. `config` is the file the tool's CLI writes (snapshotted by backups unless
   * `backup: false`, for files that also hold unrelated live state, like ~/.claude.json).
   */
  mcp?: { add: string[]; remove: string[]; config: PathSpec; backup?: boolean };
  /**
   * The tool runs commands in a sandbox that can't write to ~/.friday by default, so `remember`
   * from inside it would fail. Friday adds ~/.friday as a writable root in the tool's config.
   * `codex-toml`: `[sandbox_workspace_write].writable_roots` in Codex's config.toml.
   */
  sandbox?: { format: 'codex-toml'; config: PathSpec };
  /**
   * Lifecycle hooks Friday installs: `start` adds project notes to the session's context, `end` and
   * `compact` capture the session; `prompt` brings in topics a prompt names (see `capture` in friday.json). `events` maps each to the tool's own
   * event name; leave one out to skip it.
   * `claude`: Claude Code's settings shape, `{ hooks: { Event: [{ hooks: [{ type, command, timeout }] }] } }`,
   * merged into a JSON file the tool also uses for other settings; only Friday's handlers are touched.
   * `copilot`: a hook file Friday owns, `{ version: 1, hooks: { event: [{ type, bash, powershell, timeoutSec }] } }`.
   * `antigravity`: a JSON file of named hooks, `{ friday: { Event: [{ type, command, timeout }] } }`; Friday's name is its
   * own there, and a tool call's events hold groups with a `matcher`.
   * `script`: the harness's `script` puts them in.
   * `timeouts` are seconds per event, where the tool's default is too short or its maximum is lower; `unit: 'ms'` for a
   * tool that wants them written in milliseconds.
   */
  hooks?: {
    format: 'claude' | 'copilot' | 'antigravity' | 'script';
    file: PathSpec;
    events: Partial<Record<HookEvent, string>>;
    timeouts?: Partial<Record<HookEvent, number>>;
    unit?: 'ms';
    /** Shown after install, e.g. a trust step the user has to take once. */
    notice?: string;
    /**
     * One more event that also runs `start`, for a client of the same tool that takes context only there (VS Code's
     * Local harness reads ~/.copilot/hooks but adds context only from SessionStart). `hookEventName` is what the
     * answer names. Each event marks its own once-per-session, so one that can't add context doesn't use up the other.
     */
    alsoStart?: { event: string; hookEventName: string };
    /** The tool's event name for each event a user's own hook can use; leave one out where the tool has none. */
    names?: Partial<Record<UserHookEvent, string>>;
  };
  /**
   * Where the tool reads the user's own subagents (custom agents), so `~/.friday/agents/<name>.md` reaches
   * every harness. `markdown`: front matter (`name` too when `nameField`) and the instructions as the body.
   * `toml`: `name`, `description` and `developer_instructions` (Codex). `ext` is the file name's ending.
   * `defaults`: front matter this harness needs, unless the subagent's file says otherwise (`<harness>.<field>`).
   */
  agents?: { dir: PathSpec; format: 'markdown' | 'toml'; ext: string; nameField?: boolean; defaults?: Record<string, string> };
  capabilities: Capabilities;
  /**
   * What `friday harness import` copies from this harness: the user's own global instructions and the tool's
   * local memory. Paths may use `*` (one segment) and `**` (any depth). Friday's own block and files
   * are left out.
   */
  import?: { files: PathSpec[] };
  /**
   * How the background job runs this harness non-interactively. Runs must use no tools and must not be saved as sessions.
   */
  headless?: {
    /**
     * `{out}`: a file the tool writes its answer to (else stdout is read). `{prompt}`: the prompt as
     * an argument, for tools that can't read it from stdin (else it goes to stdin).
     */
    argv: string[];
    /** The command for an older version that stops at an option in `argv` it doesn't know, told by these words of its error. */
    older?: { says: string; argv: string[] };
    /** Appended when a runner names a model, effort or routing tier: `{model}`, `{effort}`, `{tier}`. */
    model?: string[];
    effort?: string[];
    tier?: string[];
    /** What install offers for background work: usually the tool's cheapest capable setting. */
    recommended?: { model?: string; effort?: string; tier?: string };
    /** Getting that command, for someone who has the app or the editor extension but not it. From the tool's own docs. */
    cli?: {
      install: string | { default: string; win32: string };
      docs?: string;
      /** Another way worth knowing. */
      note?: string;
      signIn?: string;
      /** Arguments that make it exit 0 when signed in and something else when not. */
      signedIn?: string[];
      /**
       * Where the harness's app keeps the same command, for someone who has the app only. `*` stands for one folder
       * whose name changes, like a version. Used only once the user said so: a company may have left it out on purpose.
       */
      inside?: PerOs;
    };
  };
  /**
   * The harness has an app that can start a chat on this computer by itself, on a schedule. `app`: what people call
   * it. `here`: where it is installed, so it isn't offered where it isn't. `where`: which kind of chat there can make
   * one. `message`: what to paste there, when the usual message isn't right; `{folder}` is the folder it runs in.
   */
  schedule?: { app: string; here?: PerOs; where?: string; message?: string };
  /** The tool's models: what Friday ships, plus what the tool's own CLI lists (see models.ts). */
  models?: {
    /** A command that prints the model catalog without a login, and the shape of its output. */
    discover?: { argv: string[]; format: 'codex-catalog' | 'copilot-config-help' };
    known?: ModelInfo[];
    /** Where a person finds the names of this harness's models, said when they pick one. */
    find?: string;
  };
  /** Extra lines appended to this harness's rendered instructions. */
  overlay?: string;
  /** Where the facts in this spec come from, shown by `friday harness --json`. */
  sources?: string[];
  notes?: string[];
}
