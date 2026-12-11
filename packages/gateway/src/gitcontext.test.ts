import type { GitInfo, Heartbeat } from "@harness/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { Registry } from "./registry.js";
import type { Relay } from "./relay.js";
import { Sessions, type Complete, type Session } from "./sessions.js";

const beat = (): Heartbeat => {
  return { nodeId: "pc", kind: "local", busy: false, models: [{ id: "qwen", loaded: true }], roots: ["proj"], allowedTools: ["read_file"], platform: "win32" };
};

const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !check(); i++) {
    await new Promise((r) => {
      return setTimeout(r, 5);
    });
  }
  expect(check()).toBe(true);
};

const onMain: GitInfo = {
  repo: true,
  folder: "C:\\work\\app",
  root: "C:\\work\\app",
  branch: "main",
  dirty: true,
  worktrees: [
    { path: "C:\\work\\app", branch: "main", current: true },
    { path: "C:\\work\\app-feature", branch: "feature", current: false },
  ],
};

let registry: Registry;
let complete: ReturnType<typeof vi.fn<Complete>>;
let systemSeen: string[];
let relay: { callTool: ReturnType<typeof vi.fn>; request: ReturnType<typeof vi.fn>; callClaude: ReturnType<typeof vi.fn>; callModel: ReturnType<typeof vi.fn>; callSettings: ReturnType<typeof vi.fn> };

const sessionsWith = (gitContext?: (device: string, root: string, session: string) => Promise<GitInfo | undefined>): Sessions => {
  return new Sessions({ registry, relay: relay as unknown as Pick<Relay, "callTool">, complete: complete, gitContext });
};

// Sends one message and returns the system prompt the model was given.
const systemPromptOf = async (sessions: Sessions, chat = false): Promise<string> => {
  const s: Session = chat ? sessions.create({ model: "qwen" }) : sessions.create({ model: "qwen", device: "pc", root: "proj" });
  s.send("hi");
  await until(() => {
    return s.events.some((e) => {
      return e.type === "done" || e.type === "error";
    });
  });
  expect(s.events.some((e) => {
    return e.type === "error";
  })).toBe(false);
  return systemSeen.at(-1) ?? "";
};

beforeEach(() => {
  registry = new Registry();
  registry.upsert(beat());
  systemSeen = [];
  complete = vi.fn<Complete>(async (_model, messages) => {
    const first = messages[0];
    systemSeen.push(first && typeof first.content === "string" ? first.content : "");
    return { role: "assistant", content: "ok" };
  });
  relay = {
    callTool: vi.fn(async () => {
      return { ok: true, output: JSON.stringify(onMain) };
    }),
    request: vi.fn(),
    callClaude: vi.fn(),
    callModel: vi.fn(),
    callSettings: vi.fn(),
  };
});

describe("what the model is told about git", () => {
  it("gets the branch, whether anything is uncommitted, and the other worktrees by path", async () => {
    const prompt = await systemPromptOf(sessionsWith(() => {
      return Promise.resolve(onMain);
    }));
    expect(prompt).toContain("The branch is main, with uncommitted changes.");
    expect(prompt).toContain("C:\\work\\app-feature (feature)");
    // The current worktree is the project folder, not an "other".
    expect(prompt).not.toContain("- C:\\work\\app (main)");
  });

  it("is asked of the session's own device and folder", async () => {
    const ask = vi.fn<(device: string, root: string, session: string) => Promise<GitInfo>>(() => {
      return Promise.resolve(onMain);
    });
    await systemPromptOf(sessionsWith(ask));
    expect(ask).toHaveBeenCalledWith("pc", "proj", expect.any(String));
  });

  it("adds nothing for a folder that is not in a repository", async () => {
    const prompt = await systemPromptOf(sessionsWith(() => {
      return Promise.resolve({ repo: false, folder: "C:\\notes", worktrees: [] });
    }));
    expect(prompt).not.toContain("git repository");
  });

  it("adds nothing, and the turn still runs, when the device cannot say", async () => {
    const failing = await systemPromptOf(sessionsWith(() => {
      return Promise.reject(new Error("tunnel closed"));
    }));
    expect(failing).not.toContain("git repository");
    const missing = await systemPromptOf(sessionsWith(() => {
      return Promise.resolve(undefined);
    }));
    expect(missing).not.toContain("git repository");
  });

  it("does not ask for a chat, which has no folder", async () => {
    const ask = vi.fn(() => {
      return Promise.resolve(onMain);
    });
    await systemPromptOf(sessionsWith(ask), true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("tells a detached head by its commit", async () => {
    const prompt = await systemPromptOf(sessionsWith(() => {
      return Promise.resolve({ repo: true, root: "C:\\work\\app", detached: true, head: "abc1234", dirty: false, worktrees: [] });
    }));
    expect(prompt).toContain("HEAD is detached at abc1234");
  });
});

describe("GET /sessions/:id/git", () => {
  const build = (apiKey?: string) => {
    const sessions = sessionsWith();
    const app = createApp({ registry, apiKey, relay: relay as never, loader: { ensure: vi.fn() }, sessions });
    return { app, sessions };
  };

  it("asks the session's device for git_context and passes the answer on", async () => {
    const { app, sessions } = build();
    const s = sessions.create({ model: "qwen", device: "pc", root: "proj" });
    const res = await app.request(`/sessions/${s.id}/git`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(onMain);
    expect(relay.callTool).toHaveBeenCalledWith("pc", "proj", "git_context", {}, expect.anything());
  });

  it("answers no repository for a chat, without asking a device", async () => {
    const { app, sessions } = build();
    const s = sessions.create({ model: "qwen" });
    expect(await (await app.request(`/sessions/${s.id}/git`)).json()).toEqual({ repo: false, worktrees: [] });
    expect(relay.callTool).not.toHaveBeenCalled();
  });

  it("says why when the device cannot answer, and still answers 200", async () => {
    const { app, sessions } = build();
    const s = sessions.create({ model: "qwen", device: "pc", root: "proj" });
    relay.callTool.mockResolvedValueOnce({ ok: false, output: "tool \"git_context\" is not allowed on this device" });
    const refused = await app.request(`/sessions/${s.id}/git`);
    expect(refused.status).toBe(200);
    const body = (await refused.json()) as { repo: boolean; worktrees: unknown[]; note?: string };
    expect(body).toMatchObject({ repo: false, worktrees: [] });
    expect(body.note).toContain("not allowed");
    relay.callTool.mockRejectedValueOnce(new Error("tunnel closed"));
    expect(await (await app.request(`/sessions/${s.id}/git`)).json()).toMatchObject({ repo: false, note: "tunnel closed" });
  });

  it("is 404 for an unknown conversation and needs the key", async () => {
    const { app } = build("k");
    expect((await app.request("/sessions/nope/git")).status).toBe(401);
    expect((await app.request("/sessions/nope/git", { headers: { authorization: "Bearer k" } })).status).toBe(404);
  });
});
