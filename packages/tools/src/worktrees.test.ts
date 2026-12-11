import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkGit } from "./dev-tools.js";
import { findTool } from "./tools.js";
import { gitPrompt, otherWorktrees, readGitContext } from "./worktrees.js";

let base: string;
let repo: string;

const git = (cwd: string, ...args: string[]): string => {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
};

const same = (a: string, b: string): boolean => {
  return a.toLowerCase() === b.toLowerCase();
};

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "harness-wt-")));
  repo = path.join(base, "repo");
  await fs.mkdir(repo);
  git(repo, "init", "-q", "-b", "main");
  await fs.writeFile(path.join(repo, "a.txt"), "one\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-q", "-m", "first");
});

afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("readGitContext", () => {
  it("says there is no repository for a folder that is not in one", async () => {
    const plain = path.join(base, "plain");
    await fs.mkdir(plain);
    expect(await readGitContext(plain)).toEqual({ repo: false, folder: plain, worktrees: [] });
    expect(gitPrompt({ repo: false, worktrees: [] })).toBe("");
  });

  it("reports the repository, the branch and whether anything is uncommitted", async () => {
    const clean = await readGitContext(repo);
    expect(clean).toMatchObject({ repo: true, branch: "main", dirty: false });
    expect(same(clean.root ?? "", repo)).toBe(true);
    expect(clean.detached).toBeUndefined();
    await fs.writeFile(path.join(repo, "b.txt"), "new\n");
    expect((await readGitContext(repo)).dirty).toBe(true);
  });

  it("works from a folder inside the repository", async () => {
    await fs.mkdir(path.join(repo, "src"));
    const context = await readGitContext(path.join(repo, "src"));
    expect(context.branch).toBe("main");
    expect(same(context.root ?? "", repo)).toBe(true);
  });

  it("says when HEAD is detached", async () => {
    git(repo, "checkout", "-q", "--detach");
    const context = await readGitContext(repo);
    expect(context.detached).toBe(true);
    expect(context.branch).toBeUndefined();
    expect(context.head).toMatch(/^[0-9a-f]+$/);
    expect(gitPrompt(context)).toContain("detached");
  });

  it("lists the other worktrees of the repository, from either one", async () => {
    const other = path.join(base, "repo-feature");
    git(repo, "worktree", "add", "-q", "-b", "feature", other);
    const fromMain = await readGitContext(repo);
    expect(fromMain.worktrees).toHaveLength(2);
    expect(fromMain.worktrees.find((w) => {
      return !w.current;
    })).toMatchObject({ branch: "feature" });
    expect(await otherWorktrees(repo)).toHaveLength(1);
    // From the other worktree the first one is the other.
    const fromFeature = await readGitContext(other);
    expect(fromFeature.branch).toBe("feature");
    const others = await otherWorktrees(other);
    expect(others).toHaveLength(1);
    expect(same(others[0] ?? "", repo)).toBe(true);
    expect(gitPrompt(fromMain)).toContain("repo-feature");
  });

  it("leaves out a worktree entry that names a folder which does not point back at the repository", async () => {
    const other = path.join(base, "repo-feature");
    git(repo, "worktree", "add", "-q", "-b", "feature", other);
    // A hostile repository writes a record that names an unrelated folder.
    const victim = path.join(base, "victim");
    await fs.mkdir(victim);
    const records = path.join(repo, ".git", "worktrees");
    const name = (await fs.readdir(records))[0] ?? "";
    await fs.writeFile(path.join(records, name, "gitdir"), `${path.join(victim, ".git")}\n`);
    expect(await otherWorktrees(repo)).toEqual([]);
    // Nor does a folder whose own .git file names some other repository's record.
    const elsewhere = path.join(base, "elsewhere");
    await fs.mkdir(elsewhere);
    git(elsewhere, "init", "-q");
    await fs.writeFile(path.join(records, name, "gitdir"), `${path.join(elsewhere, ".git")}\n`);
    expect(await otherWorktrees(repo)).toEqual([]);
  });
});

describe("reaching another worktree", () => {
  const run = (name: string, args: Record<string, unknown>, cwd: string, extra?: string[]): Promise<string> => {
    const tool = findTool(name);
    if (!tool) {
      return Promise.reject(new Error(`no tool ${name}`));
    }
    return tool.run(args, { cwd, moreRoots: extra
      ? () => {
          return Promise.resolve(extra);
        }
      : undefined });
  };

  it("lets file tools read and write in a worktree they were told about, and nowhere else", async () => {
    const other = path.join(base, "repo-feature");
    git(repo, "worktree", "add", "-q", "-b", "feature", other);
    const unrelated = path.join(base, "unrelated");
    await fs.mkdir(unrelated);
    await fs.writeFile(path.join(unrelated, "secret.txt"), "no");
    const more = await otherWorktrees(repo);
    expect(await run("read_file", { path: path.join(other, "a.txt") }, repo, more)).toContain("one");
    await run("write_file", { path: path.join(other, "new.txt"), content: "hi" }, repo, more);
    expect(await fs.readFile(path.join(other, "new.txt"), "utf8")).toBe("hi");
    await expect(run("read_file", { path: path.join(unrelated, "secret.txt") }, repo, more)).rejects.toThrow("outside the working directory");
    // Without the list, the worktree is as far away as any other folder.
    await expect(run("read_file", { path: path.join(other, "a.txt") }, repo)).rejects.toThrow("outside the working directory");
  });

  it("runs git in a worktree when given its path, and refuses a folder that is not one", async () => {
    const other = path.join(base, "repo-feature");
    git(repo, "worktree", "add", "-q", "-b", "feature", other);
    const more = await otherWorktrees(repo);
    expect((await run("git_read", { args: ["branch", "--show-current"], path: other }, repo, more)).trim()).toContain("feature");
    expect((await run("git_read", { args: ["branch", "--show-current"] }, repo, more)).trim()).toContain("main");
    await expect(run("git_read", { args: ["status"], path: base }, repo, more)).rejects.toThrow("outside the working directory");
  });

  it("has no git_context for the model to call, and the device answers it as JSON", async () => {
    expect(findTool("git_context")?.hidden).toBe(true);
    const parsed = JSON.parse(await run("git_context", {}, repo)) as { repo: boolean; branch?: string };
    expect(parsed).toMatchObject({ repo: true, branch: "main" });
  });
});

describe("git commands for worktrees", () => {
  it("lists worktrees in git_read and adds or removes them in git_write", () => {
    expect(() => {
      checkGit("read", ["worktree", "list", "--porcelain"]);
    }).not.toThrow();
    expect(() => {
      checkGit("write", ["worktree", "add", "../x", "-b", "x"]);
    }).not.toThrow();
    expect(() => {
      checkGit("write", ["worktree", "remove", "../x"]);
    }).not.toThrow();
  });

  it("keeps everything else about worktrees out", () => {
    expect(() => {
      checkGit("read", ["worktree", "add", "../x"]);
    }).toThrow("not allowed in git_read");
    expect(() => {
      checkGit("read", ["worktree", "list", "--force"]);
    }).toThrow("does not take");
    expect(() => {
      checkGit("write", ["worktree", "prune"]);
    }).toThrow("not allowed in git_write");
    expect(() => {
      checkGit("write", ["worktree", "remove", "--force", "../x"]);
    }).toThrow("uncommitted work");
    expect(() => {
      checkGit("write", ["worktree", "remove", "-f", "../x"]);
    }).toThrow("uncommitted work");
  });

  it("allows -c to create a branch with switch, and still refuses it as a configuration option elsewhere", () => {
    expect(() => {
      checkGit("write", ["switch", "-c", "feat/x", "origin/main"]);
    }).not.toThrow();
    expect(() => {
      checkGit("write", ["commit", "-c", "core.hooksPath=x"]);
    }).toThrow("not allowed");
    expect(() => {
      checkGit("read", ["log", "-c", "alias.x=!y"]);
    }).toThrow("not allowed");
  });
});
