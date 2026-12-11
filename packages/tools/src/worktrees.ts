import fs from "node:fs/promises";
import path from "node:path";
import { runProgram } from "./dev-tools.js";
import type { ToolSpec } from "./helpers.js";

// What this device knows about the git repository a project folder is in: where it is, the branch, whether anything is uncommitted,
// and the other worktrees of the same repository. The device works this out; the model and the page are only told the result.

export interface Worktree {
  path: string;
  // The branch checked out there, when it is on one.
  branch?: string;
  // The folder the session works in, not another one.
  current: boolean;
}

export interface GitContext {
  repo: boolean;
  // The absolute path of the folder the session works in.
  folder?: string;
  // The top of the working tree the folder is in.
  root?: string;
  branch?: string;
  detached?: boolean;
  // The short id of the commit checked out, when there is one.
  head?: string;
  dirty?: boolean;
  // Every worktree of this repository that checks out, including the current one. Only worktrees that point back at this repository.
  worktrees: Worktree[];
}

const git = async (cwd: string, args: string[]): Promise<{ code: number; stdout: string }> => {
  const result = await runProgram("git", ["--no-pager", ...args], { cwd, timeoutMs: 10_000 });
  return { code: result.code, stdout: result.stdout };
};

// Paths are the same folder: on Windows and macOS without regard to case, as those file systems see them.
const same = (a: string, b: string): boolean => {
  const fold = process.platform === "win32" || process.platform === "darwin";
  return (fold ? a.toLowerCase() === b.toLowerCase() : a === b);
};

const real = async (file: string): Promise<string | undefined> => {
  try {
    return await fs.realpath(file);
  } catch {
    return undefined;
  }
};

interface Listed {
  path: string;
  branch?: string;
  bare: boolean;
}

const parseWorktrees = (text: string): Listed[] => {
  const listed: Listed[] = [];
  let current: Listed | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length), bare: false };
      listed.push(current);
    } else if (current && line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    } else if (current && line === "bare") {
      current.bare = true;
    }
  }
  return listed;
};

// A worktree counts only if it points back at this repository. `git worktree list` reads records inside the repository, and a hostile
// repository can write a record naming any folder, so the folder itself must agree: its `.git` file names a record under this
// repository's own `worktrees` folder, and that record names the folder's `.git` in turn. (The main worktree has a `.git` folder that
// is the repository itself.)
const pointsBack = async (folder: string, common: string): Promise<boolean> => {
  const dotGit = path.join(folder, ".git");
  let stat;
  try {
    stat = await fs.stat(dotGit);
  } catch {
    return false;
  }
  if (stat.isDirectory()) {
    const inside = await real(dotGit);
    return inside !== undefined && same(inside, common);
  }
  const text = await fs.readFile(dotGit, "utf8").catch(() => {
    return "";
  });
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  if (!match?.[1]) {
    return false;
  }
  const record = await real(path.resolve(folder, match[1]));
  if (record === undefined || !same(path.dirname(record), path.join(common, "worktrees"))) {
    return false;
  }
  const back = await fs.readFile(path.join(record, "gitdir"), "utf8").catch(() => {
    return "";
  });
  const named = await real(path.resolve(record, back.trim()));
  const mine = await real(dotGit);
  return named !== undefined && mine !== undefined && same(named, mine);
};

export const readGitContext = async (cwd: string): Promise<GitContext> => {
  const folder = (await real(cwd)) ?? path.resolve(cwd);
  let top;
  try {
    top = await git(cwd, ["rev-parse", "--show-toplevel"]);
  } catch {
    return { repo: false, folder, worktrees: [] };
  }
  if (top.code !== 0) {
    return { repo: false, folder, worktrees: [] };
  }
  const root = (await real(top.stdout.trim())) ?? top.stdout.trim();
  const commonOut = await git(cwd, ["rev-parse", "--git-common-dir"]);
  const common = commonOut.code === 0 ? await real(path.resolve(cwd, commonOut.stdout.trim())) : undefined;

  const symbolic = await git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const branch = symbolic.code === 0 && symbolic.stdout.trim() !== "" ? symbolic.stdout.trim() : undefined;
  const head = await git(cwd, ["rev-parse", "--short", "HEAD"]);
  const status = await git(cwd, ["status", "--porcelain"]);

  const worktrees: Worktree[] = [];
  if (common) {
    const listed = await git(cwd, ["worktree", "list", "--porcelain"]);
    for (const item of listed.code === 0 ? parseWorktrees(listed.stdout) : []) {
      const folder = item.bare ? undefined : await real(item.path);
      if (folder === undefined) {
        continue;
      }
      if (same(folder, root)) {
        worktrees.push({ path: folder, ...(item.branch ? { branch: item.branch } : {}), current: true });
      } else if (await pointsBack(folder, common)) {
        worktrees.push({ path: folder, ...(item.branch ? { branch: item.branch } : {}), current: false });
      }
    }
  }
  return {
    repo: true,
    folder,
    root,
    ...(branch ? { branch } : { detached: true }),
    ...(head.code === 0 && head.stdout.trim() !== "" ? { head: head.stdout.trim() } : {}),
    dirty: status.code === 0 && status.stdout.trim() !== "",
    worktrees,
  };
};

// The other worktrees of the repository the folder is in, which a session may read and change as well as its own folder.
export const otherWorktrees = async (cwd: string): Promise<string[]> => {
  const context = await readGitContext(cwd).catch(() => {
    return undefined;
  });
  return (context?.worktrees ?? []).filter((w) => {
    return !w.current;
  }).map((w) => {
    return w.path;
  });
};

// What the model is told about git at the start of a turn. Nothing for a folder that is not in a repository.
export const gitPrompt = (context: GitContext): string => {
  if (!context.repo) {
    return "";
  }
  const lines = [`This folder is in a git repository (top of the working tree: ${context.root ?? "unknown"}).`];
  lines.push(context.branch ? `The branch is ${context.branch}${context.dirty ? ", with uncommitted changes" : ", with no uncommitted changes"}.` : `HEAD is detached${context.head ? ` at ${context.head}` : ""}${context.dirty ? ", with uncommitted changes" : ""}.`);
  const others = context.worktrees.filter((w) => {
    return !w.current;
  });
  if (others.length > 0) {
    lines.push("Other worktrees of this repository, which you may read and change by their full path (pass the same path to git_read or git_write to run git there):");
    for (const w of others) {
      lines.push(`- ${w.path}${w.branch ? ` (${w.branch})` : " (detached)"}`);
    }
  }
  return lines.join("\n");
};

// Not offered to the model: the gateway asks for it at the start of a turn to show the branch and to tell the model.
export const gitContextTool: ToolSpec = {
  def: { type: "function", function: { name: "git_context", description: "The git repository this project is in: its branch and worktrees.", parameters: { type: "object", properties: {} } } },
  needsApproval: false,
  group: "device",
  level: "read",
  requires: "git",
  hidden: true,
  describe: () => {
    return "read the project's git branch and worktrees";
  },
  async run(_a, ctx) {
    return JSON.stringify(await readGitContext(ctx.cwd));
  },
};
