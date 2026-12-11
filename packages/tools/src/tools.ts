import fs from "node:fs/promises";
import path from "node:path";
import { browserTools } from "./browser-tools.js";
import { devTools } from "./dev-tools.js";
import { fileChange } from "./diff.js";
import { num, resolveInside, show, str, truncate, type ToolContext, type ToolLevel, type ToolSpec } from "./helpers.js";
import { instructionTools } from "./instructions.js";
import { runShell } from "./shell.js";
import { skillTools } from "./skills.js";
import { startTask } from "./tasks.js";
import { taskTools } from "./task-tools.js";
import { webFetch } from "./web-fetch.js";
import { gitContextTool } from "./worktrees.js";

export { resolveInside, truncate, type ToolContext, type ToolSpec } from "./helpers.js";

const MAX_FILE_BYTES = 1_000_000;
const SKIP_DIRS = new Set([".git", "node_modules", "dist", ".next", "bench-results"]);

const readText = async (file: string): Promise<string> => {
  const stat = await fs.stat(file);
  if (stat.isDirectory()) {
    throw new Error("path is a directory; use list_dir");
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(`file is larger than ${MAX_FILE_BYTES} bytes`);
  }
  const buf = await fs.readFile(file);
  if (buf.includes(0)) {
    throw new Error("file looks binary");
  }
  return buf.toString("utf8");
};

const rel = (cwd: string, file: string) => {
  return path.relative(cwd, file) || ".";
};

// A path the model gave, kept inside the project folder or one of its repository's worktrees, which the device vouches for.
const inside = (ctx: ToolContext, requested: string): Promise<string> => {
  return resolveInside(ctx.cwd, requested, ctx.moreRoots);
};

const readFile: ToolSpec = {
  def: {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a text file. Returns numbered lines. Use offset and limit for large files.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to the working directory" },
          offset: { type: "number", description: "1-based line to start at" },
          limit: { type: "number", description: "Maximum lines to return (default 2000)" },
        },
        required: ["path"],
      },
    },
  },
  needsApproval: false,
  group: "device",
  level: "read",
  describe: (a) => {
    return `read ${show(a.path)}`;
  },
  async run(a, ctx) {
    const lines = (await readText(await inside(ctx, str(a, "path")))).split("\n");
    const start = Math.max(1, Math.floor(num(a, "offset") ?? 1));
    const limit = Math.max(1, Math.floor(num(a, "limit") ?? 2000));
    const end = start - 1 + limit;
    const body = lines.slice(start - 1, end).map((l, i) => {
      return `${start + i}\t${l}`;
    }).join("\n");
    const left = lines.length - end;
    const more = left > 0 ? `\n[... ${left} more line${left === 1 ? "" : "s"}; use offset ${end + 1}]` : "";
    return truncate(body + more);
  },
};

const listDir: ToolSpec = {
  def: {
    type: "function",
    function: {
      name: "list_dir",
      description: "List the entries of a directory. Directories end with a slash.",
      parameters: { type: "object", properties: { path: { type: "string", description: "Directory, default is the working directory" } } },
    },
  },
  needsApproval: false,
  group: "device",
  level: "read",
  describe: (a) => {
    return `list ${show(a.path, ".")}`;
  },
  async run(a, ctx) {
    const dir = await inside(ctx, typeof a.path === "string" ? a.path : ".");
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const names = entries.map((e) => {
      return (e.isDirectory() ? `${e.name}/` : e.name);
    }).sort();
    return truncate(names.slice(0, 500).join("\n") + (names.length > 500 ? `\n[... ${names.length - 500} more]` : "")) || "(empty)";
  },
};

// eslint-disable-next-line func-style -- generators cannot be arrow functions
async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        yield* walk(path.join(dir, entry.name));
      }
    } else if (entry.isFile()) {
      yield path.join(dir, entry.name);
    }
  }
}

const grep: ToolSpec = {
  def: {
    type: "function",
    function: {
      name: "grep",
      description: "Search text files under a path for a regular expression. Skips .git and node_modules. Returns file:line:text.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "JavaScript regular expression" },
          path: { type: "string", description: "File or directory, default is the working directory" },
        },
        required: ["pattern"],
      },
    },
  },
  needsApproval: false,
  group: "device",
  level: "read",
  describe: (a) => {
    return `grep ${show(a.pattern)} in ${show(a.path, ".")}`;
  },
  async run(a, ctx) {
    let re: RegExp;
    try {
      re = new RegExp(str(a, "pattern"));
    } catch (err) {
      throw new Error(`invalid regular expression: ${(err as Error).message}`, { cause: err });
    }
    const start = await inside(ctx, typeof a.path === "string" ? a.path : ".");
    const files = (await fs.stat(start)).isDirectory() ? walk(start) : [start];
    const hits: string[] = [];
    for await (const file of files) {
      if (hits.length >= 100) {
        break;
      }
      let text: string;
      try {
        text = await readText(file);
      } catch {
        continue;
      }
      text.split("\n").forEach((line, i) => {
        if (hits.length < 100 && re.test(line)) {
          hits.push(`${rel(ctx.cwd, file)}:${i + 1}:${line.slice(0, 300)}`);
        }
      });
    }
    return hits.length ? truncate(hits.join("\n") + (hits.length >= 100 ? "\n[... stopped at 100 matches]" : "")) : "no matches";
  },
};

const writeFile: ToolSpec = {
  def: {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a file with the given content. Creates parent directories.",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
        required: ["path", "content"],
      },
    },
  },
  needsApproval: true,
  group: "device",
  level: "change",
  describe: (a) => {
    return `write ${show(a.path)} (${typeof a.content === "string" ? a.content.length : 0} characters)`;
  },
  async run(a, ctx) {
    const file = await inside(ctx, str(a, "path"));
    const content = str(a, "content");
    // What was there before, for the side panel: nothing if the file is new, or just a note if it is not readable as text.
    const exists = await fs.stat(file).then(() => {
      return true;
    }, () => {
      return false;
    });
    const before = exists
      ? await readText(file).catch(() => {
          return null;
        })
      : undefined;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, "utf8");
    ctx.report?.(before === null ? { path: rel(ctx.cwd, file), created: false, added: 0, removed: 0, note: "binary or large file, not shown" } : fileChange(rel(ctx.cwd, file), before, content));
    return `wrote ${content.length} characters to ${rel(ctx.cwd, file)}`;
  },
};

const objectOf = (value: unknown): Record<string, unknown> => {
  return typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value)) : {};
};

// One edit, on text that already uses plain \n. The label names the edit in an error when a call has several.
const applyEdit = (body: string, oldText: unknown, newText: unknown, all: boolean, label: string): string => {
  if (typeof oldText !== "string" || typeof newText !== "string") {
    throw new Error(`${label}"old_string" and "new_string" must be strings`);
  }
  const from = oldText.replace(/\r\n/g, "\n");
  const to = newText.replace(/\r\n/g, "\n");
  if (!from) {
    throw new Error(`${label}old_string must not be empty`);
  }
  const count = body.split(from).length - 1;
  if (count === 0) {
    throw new Error(`${label}old_string was not found; read the file again and copy it exactly`);
  }
  if (count > 1 && !all) {
    throw new Error(`${label}old_string matches ${count} times; include more surrounding context, or set replace_all`);
  }
  return body.split(from).join(to);
};

const editFile: ToolSpec = {
  def: {
    type: "function",
    function: {
      name: "edit_file",
      description: "Replace exact text in a file. Give old_string and new_string, or an edits list of such pairs, applied in order and all or nothing (if one fails, the file is left unchanged and the error names it). Each old_string must match exactly once, so include enough context, unless replace_all is true: then every match is replaced. Write line breaks as \\n; the file's own line endings (CRLF or LF) are matched and kept.",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" }, replace_all: { type: "boolean", description: "Replace every match instead of requiring exactly one" }, edits: { type: "array", description: "Several edits to one file, applied in order. Use instead of old_string and new_string.", items: { type: "object", properties: { old_string: { type: "string" }, new_string: { type: "string" }, replace_all: { type: "boolean" } }, required: ["old_string", "new_string"] } } },
        required: ["path"],
      },
    },
  },
  needsApproval: true,
  group: "device",
  level: "change",
  describe: (a) => {
    return `edit ${show(a.path)}`;
  },
  async run(a, ctx) {
    const file = await inside(ctx, str(a, "path"));
    const given = a.edits;
    if (given !== undefined && a.old_string !== undefined) {
      throw new Error("give either edits or old_string and new_string, not both");
    }
    if (Array.isArray(given) && given.length === 0) {
      throw new Error("edits must not be empty");
    }
    const text = await readText(file);
    // Matched and edited with plain \n, then written back in the file's own ending, so the file never ends up with both.
    const crlf = text.includes("\r\n");
    let edited = text.replace(/\r\n/g, "\n");
    if (Array.isArray(given)) {
      for (const [i, one] of given.entries()) {
        const e = objectOf(one);
        edited = applyEdit(edited, e.old_string, e.new_string, e.replace_all === true, `edit ${i + 1}: `);
      }
    } else {
      edited = applyEdit(edited, a.old_string, a.new_string, a.replace_all === true, "");
    }
    const updated = crlf ? edited.replace(/\n/g, "\r\n") : edited;
    await fs.writeFile(file, updated, "utf8");
    ctx.report?.(fileChange(rel(ctx.cwd, file), text, updated));
    return `edited ${rel(ctx.cwd, file)}`;
  },
};

const runCommand: ToolSpec = {
  def: {
    type: "function",
    function: {
      name: "run_command",
      description: "Run a command in this device's own shell (PowerShell on Windows, bash or zsh on macOS and Linux) in the working directory, and return its output and exit code. Use it for anything the other tools do not cover: build, test, install packages, move or delete files, git, curl, and any other program installed here. Times out after 120 seconds, unless background is true: then it keeps running and you get a task id straight away (read it with task_output, stop it with task_stop), for a dev server or a long build.",
      parameters: { type: "object", properties: { command: { type: "string", description: "The command line, in the syntax of the shell named in the instructions" }, background: { type: "boolean", description: "Keep it running in the background and return a task id" } }, required: ["command"] },
    },
  },
  needsApproval: true,
  group: "device",
  level: "change",
  describe: (a) => {
    return `${a.background === true ? "run in the background" : "run"}: ${show(a.command)}`;
  },
  async run(a, ctx) {
    if (a.background === true) {
      const task = startTask(ctx.session ?? "local", str(a, "command"), ctx.cwd);
      return `started task ${task.id} in the background: ${task.command}\nRead its output with task_output and stop it with task_stop.`;
    }
    const result = await runShell(str(a, "command"), ctx.cwd);
    const note = result.timedOut ? "\n[timed out after 120 seconds]" : "";
    return `exit code ${String(result.code)}\n${truncate(result.output.trim() || "(no output)")}${note}`;
  },
};

export const tools: ToolSpec[] = [readFile, listDir, grep, writeFile, editFile, runCommand, webFetch, ...devTools, gitContextTool, ...skillTools, ...instructionTools, ...taskTools, ...browserTools];

// The names of the tools a device offers: each group is off, read-only, or able to change things.
export const toolNamesFor = (device: ToolLevel | "off", remote: ToolLevel | "off"): string[] => {
  const level = { device, remote };
  return tools.filter((t) => {
    const allowed = level[t.group];
    return t.hidden !== true && t.optIn === undefined && (allowed === "change" || (allowed === "read" && t.level === "read"));
  }).map((t) => {
    return t.def.function.name;
  });
};

export const findTool = (name: string): ToolSpec | undefined => {
  return tools.find((t) => {
    return t.def.function.name === name;
  });
};
