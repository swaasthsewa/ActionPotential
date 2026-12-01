// Shared plumbing for the Kiro hook scripts in scripts/hooks/ (CR1-R9.2, CR-T02, AC-R17.8). Each hook in .kiro/hooks/*.json
// runs `node --experimental-strip-types scripts/hooks/<hook>.ts`, so no regex or quote is ever escaped for cmd, PowerShell
// or sh. The scripts read the hook event JSON from stdin, turn `\` into `/` in paths, and start child processes without a
// shell (except npm on Windows, which is a .cmd file), so a path with a space stays one argument.
//
// `--dry-run[=<status>]` prints each step as one JSON line instead of running it, and treats it as exiting with <status>
// (default 0). tests/unit/kiro-hooks.test.ts uses it to run every hook with Windows and POSIX payloads.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository root. Steps run here, whatever directory Kiro starts the hook in. */
export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

export type HookEvent = Record<string, unknown>;

/** One child process a hook starts. `node` runs with the current Node binary; `npm` is only for non-Node tools (Playwright). */
export interface Step {
  program: "node" | "npm";
  args: string[];
  /** Working directory; defaults to ROOT. */
  cwd?: string;
  /** Collect stdout and stderr instead of passing them through. */
  capture?: boolean;
}

export interface StepResult {
  status: number;
  /** stdout then stderr, only when the step was captured. */
  output: string;
}

export interface HookContext {
  /** Command-line arguments, without --dry-run and without an unexpanded `{{filePath}}`. */
  args: string[];
  /** The hook event JSON from stdin, or {} when there is none or it is not an object. */
  event: HookEvent;
  run: (step: Step) => StepResult;
  log: (line: string) => void;
  error: (line: string) => void;
}

export const toPosix = (p: string): string => p.replace(/\\/g, "/");

/** Parses the hook event JSON; anything that is not a JSON object gives {}. */
export function parseEvent(raw: string): HookEvent {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as HookEvent) : {};
  } catch {
    return {};
  }
}

const record = (v: unknown): HookEvent => (v && typeof v === "object" && !Array.isArray(v) ? (v as HookEvent) : {});

/** The saved or created file in a file event, with `/` separators. Kiro does not document the field, so accept the common ones. */
export function pathFromEvent(event: HookEvent): string {
  const input = record(event.tool_input);
  for (const v of [event.file_path, event.filePath, event.path, input.path, input.file_path, input.filePath]) {
    if (typeof v === "string" && v) return toPosix(v);
  }
  return "";
}

/** The file a file hook is about: the first argument (Kiro's `{{filePath}}`), else the event's path. Always `/` separators. */
export function hookPath(ctx: Pick<HookContext, "args" | "event">): string {
  const arg = ctx.args[0];
  return arg ? toPosix(arg) : pathFromEvent(ctx.event);
}

/** Every string inside a tool input (the shell command, and anything else), so a renamed field is still checked. */
export function stringsIn(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 8) return out;
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringsIn(x, out, depth + 1);
  else if (v && typeof v === "object") for (const x of Object.values(v)) stringsIn(x, out, depth + 1);
  return out;
}

// ---------- git … commit ----------

/** git global options that may take their value as the next word (`git -C dir commit`, `git -c k=v commit`). */
const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"]);
const CONTROL = new Set([";", "&", "&&", "|", "||", "(", ")", "\n"]);

/**
 * Splits a shell command line into words and control operators. Quotes group words; a backslash is kept as a character
 * (it is a path separator on Windows), so this is a matcher's tokenizer, not a full sh parser.
 */
export function shellWords(command: string): string[] {
  const out: string[] = [];
  let word = "";
  let inWord = false;
  const flush = () => {
    if (inWord) out.push(word);
    word = "";
    inWord = false;
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i] ?? "";
    if (ch === '"' || ch === "'") {
      const end = command.indexOf(ch, i + 1);
      const stop = end < 0 ? command.length : end;
      word += command.slice(i + 1, stop);
      inWord = true;
      i = stop;
    } else if (ch === "\n" || ch === "\r") {
      flush();
      out.push("\n");
    } else if (/\s/.test(ch)) {
      flush();
    } else if (ch === ";" || ch === "(" || ch === ")" || ch === "`") {
      flush();
      out.push(ch === "`" ? ";" : ch);
    } else if (ch === "&" || ch === "|") {
      flush();
      const double = command[i + 1] === ch;
      out.push(double ? ch + ch : ch);
      if (double) i++;
    } else if (ch === "$" && command[i + 1] === "(") {
      flush();
      out.push("(");
      i++;
    } else {
      word += ch;
      inWord = true;
    }
  }
  flush();
  return out;
}

/** `git`, `git.exe`, `/usr/bin/git` or `C:\Program Files\Git\cmd\git.exe`. */
const isGitProgram = (word: string): boolean => /^git(?:\.exe)?$/i.test(posix.basename(toPosix(word)));

/** The git subcommand after `git` and its global options at `words[i]`, with the `-C` folders on the way, or undefined. */
function gitSubcommand(words: string[], i: number): { name: string; dirs: string[] } | undefined {
  const dirs: string[] = [];
  for (let j = i + 1; j < words.length; j++) {
    const w = words[j] ?? "";
    if (CONTROL.has(w)) return undefined;
    if (GIT_OPTIONS_WITH_VALUE.has(w)) {
      if (w === "-C" && words[j + 1] !== undefined) dirs.push(toPosix(words[j + 1] ?? ""));
      j++;
      continue;
    }
    if (w.startsWith("-")) continue; // --no-pager, -P, --git-dir=x, -ck=v and other joined forms
    return { name: w, dirs };
  }
  return undefined;
}

/** A `git … commit` found in a command line, with the folders of its `-C` options in order (git applies each in turn). */
export interface GitCommit {
  dirs: string[];
}

/**
 * The first `git … commit` a shell command runs, or null: `git commit`, `git -C dir commit`, `git -c k=v commit`,
 * `cd x && git commit`, a full path to git or git.exe, and a quoted command handed to another shell (`bash -c "git commit"`).
 * `git log --grep commit` and `git commit-tree` are not commits. A quoted word that reads as a commit command counts, so
 * an unusual command errs towards running the secret scan.
 */
export function findGitCommit(command: string, depth = 0): GitCommit | null {
  const words = shellWords(command);
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? "";
    if (isGitProgram(w)) {
      const sub = gitSubcommand(words, i);
      if (sub?.name === "commit") return { dirs: sub.dirs };
    }
    // A quoted word that is itself a command line (sh -c "…", pwsh -Command "…", cmd /c "…").
    if (depth < 3 && /\s/.test(w) && w !== command) {
      const inner = findGitCommit(w, depth + 1);
      if (inner) return inner;
    }
  }
  return null;
}

export const isGitCommit = (command: string): boolean => findGitCommit(command) !== null;

// ---------- running ----------

function realRun(step: Step): StepResult {
  const npm = step.program === "npm";
  const r = spawnSync(npm ? "npm" : process.execPath, step.args, {
    cwd: step.cwd ?? ROOT,
    stdio: step.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
    // npm is npm.cmd on Windows, which only a shell can start. Steps that pass a path never use npm.
    shell: npm && process.platform === "win32",
  });
  if (r.error) return { status: 1, output: r.error.message };
  return { status: r.status ?? 1, output: step.capture ? `${r.stdout ?? ""}\n${r.stderr ?? ""}` : "" };
}

/** A node step for a repository script: `node --experimental-strip-types <script> …args`. */
export const nodeScript = (script: string, ...args: string[]): Step => ({ program: "node", args: ["--experimental-strip-types", script, ...args] });

function readStdin(): string {
  if (process.stdin.isTTY) return "";
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

/** Reads the event, builds the context (real or dry-run) and exits with the hook's status. Call it from each hook's isMain block. */
export function runHook(hook: (ctx: HookContext) => number, argv: string[] = process.argv.slice(2)): never {
  const dry = argv.find((a) => a === "--dry-run" || a.startsWith("--dry-run="));
  const dryStatus = dry?.includes("=") ? Number(dry.slice(dry.indexOf("=") + 1)) || 0 : 0;
  const args = argv.filter((a) => a !== dry && a !== "--" && !a.includes("{{"));
  let event: HookEvent | undefined;
  const ctx: HookContext = {
    args,
    // Read stdin only when a hook asks for the event, so a path given as an argument never waits on an open stdin.
    get event() {
      event ??= parseEvent(readStdin());
      return event;
    },
    run: dry
      ? (step) => {
          console.log(JSON.stringify({ step: { ...step, cwd: resolve(step.cwd ?? ROOT) } }));
          return { status: dryStatus, output: "" };
        }
      : realRun,
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  };
  process.exit(hook(ctx));
}
