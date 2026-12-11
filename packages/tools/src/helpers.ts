import fs from "node:fs/promises";
import path from "node:path";
import type { FileChange, Tool } from "@harness/core";
import type { BrowserHost, Screenshot } from "./browser-tools.js";

// What every tool shares: its shape, argument reading, output limits, and keeping paths inside the project folder.

export interface ToolContext {
  cwd: string;
  // The session the call belongs to, which owns any background task it starts.
  session?: string;
  // Folders of skills to look in as well as the usual ones.
  skillFolders?: string[];
  // The agent browser, when the owner has turned it on, and where a screenshot goes (to the person, never to the model).
  browser?: BrowserHost;
  image?: (shot: Screenshot) => void;
  // Called with what a write or edit changed, for the person to see. It does not go back to the model.
  report?: (change: FileChange) => void;
  // The person's home folder, where their skills and CLAUDE.md are (the real one unless a test says otherwise).
  home?: string;
  // Other folders a path may be in besides `cwd`: the worktrees of the same repository, which the device checks itself. Asked for only
  // when a path is outside `cwd`, so a call that stays inside it never runs git.
  moreRoots?: () => Promise<string[]>;
}

// Where a tool acts. "device" tools work on this machine's files and programs; "remote" tools reach out of it, to the web or GitHub.
export type ToolGroup = "device" | "remote";
// Whether a tool only reads or can change things. A group allowed at "read" gets its reading tools; at "change" it gets those too.
export type ToolLevel = "read" | "change";

export interface ToolSpec {
  def: Tool;
  needsApproval: boolean;
  group: ToolGroup;
  level: ToolLevel;
  // A program on the device the tool needs, such as gh. A tool whose program is missing is not offered to the model.
  requires?: string;
  // A tool the owner has to opt in to, with its own switch, whatever the tool groups allow.
  optIn?: "browser";
  // Not offered to the model: the gateway runs it for its own use.
  hidden?: boolean;
  describe(args: Args): string;
  run(args: Args, ctx: ToolContext): Promise<string>;
}

export type Args = Record<string, unknown>;

// Prints a tool argument the model supplied, which may be anything, as text for the person.
export const show = (value: unknown, fallback = ""): string => {
  return typeof value === "string" || typeof value === "number" ? String(value) : fallback;
};

export const MAX_OUTPUT = 20_000;

export const str = (args: Args, key: string): string => {
  const v = args[key];
  if (typeof v !== "string") {
    throw new Error(`"${key}" must be a string`);
  }
  return v;
};

export const num = (args: Args, key: string): number | undefined => {
  const v = args[key];
  if (v === undefined || v === null) {
    return undefined;
  }
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new Error(`"${key}" must be a number`);
  }
  return v;
};

export const truncate = (text: string, max = MAX_OUTPUT): string => {
  return text.length <= max ? text : `${text.slice(0, max)}\n[... truncated ${text.length - max} characters]`;
};

export const isInside = (root: string, target: string): boolean => {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

// Resolve a path the model gave us and refuse anything outside the working directory (or, when `moreRoots` is given, the other
// folders it names), including via symlinks (the nearest existing ancestor is resolved before checking).
export const resolveInside = async (cwd: string, requested: string, moreRoots?: () => Promise<string[]>): Promise<string> => {
  const root = await fs.realpath(cwd);
  const abs = path.resolve(root, requested);
  let probe = abs;
  for (;;) {
    try {
      const real = await fs.realpath(probe);
      const full = path.join(real, path.relative(probe, abs));
      if (!isInside(root, full)) {
        let allowed = false;
        for (const other of moreRoots ? await moreRoots() : []) {
          const folder = await fs.realpath(other).catch(() => {
            return undefined;
          });
          if (folder !== undefined && isInside(folder, full)) {
            allowed = true;
            break;
          }
        }
        if (!allowed) {
          throw new Error(`path "${requested}" is outside the working directory`);
        }
      }
      return full;
    } catch (err) {
      if ((err as Error).message.includes("outside the working directory")) {
        throw err;
      }
      const parent = path.dirname(probe);
      if (parent === probe) {
        throw new Error(`cannot resolve path "${requested}"`, { cause: err });
      }
      probe = parent;
    }
  }
};
