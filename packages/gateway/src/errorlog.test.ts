import type { Heartbeat } from "@harness/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { sqliteErrors, type ErrorLog } from "./errors.js";
import { Registry } from "./registry.js";
import type { Relay } from "./relay.js";
import { Sessions, type Complete, type Session } from "./sessions.js";
import { openDatabase } from "./sqlite.js";

const beat = (): Heartbeat => {
  return {
    nodeId: "pc",
    kind: "local",
    busy: false,
    models: [{ id: "qwen", loaded: true }],
    roots: ["proj"],
    allowedTools: ["read_file"],
    platform: "win32",
    modelControl: true,
  };
};

const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !check(); i++) {
    await new Promise((r) => {
      return setTimeout(r, 5);
    });
  }
  expect(check()).toBe(true);
};

let registry: Registry;
let log: ErrorLog;
let complete: ReturnType<typeof vi.fn<Complete>>;
let relay: { request: ReturnType<typeof vi.fn>; callTool: ReturnType<typeof vi.fn>; callClaude: ReturnType<typeof vi.fn>; callModel: ReturnType<typeof vi.fn>; callSettings: ReturnType<typeof vi.fn> };

const sessionsWith = (errors?: ErrorLog): Sessions => {
  return new Sessions({ registry, relay: relay as unknown as Pick<Relay, "callTool">, complete: complete, errors });
};

const create = (sessions: Sessions): Session => {
  return sessions.create({ model: "qwen", device: "pc", root: "proj" });
};

// Pass null for a gateway that has no error log.
const buildApp = (apiKey?: string, errors: ErrorLog | null = log) => {
  return createApp({ registry, apiKey, relay: relay as never, loader: { ensure: vi.fn() }, sessions: sessionsWith(errors ?? undefined), errors: errors ?? undefined });
};

beforeEach(() => {
  registry = new Registry();
  registry.upsert(beat());
  log = sqliteErrors(openDatabase(":memory:"));
  complete = vi.fn<Complete>();
  relay = {
    request: vi.fn(),
    callTool: vi.fn(async () => {
      return { ok: true, output: "" };
    }),
    callClaude: vi.fn(),
    callModel: vi.fn(async () => {
      return { ok: true, output: "loaded qwen" };
    }),
    callSettings: vi.fn(),
  };
});

describe("errors from a conversation", () => {
  it("writes a row with the conversation, device and model when a turn fails", async () => {
    complete.mockRejectedValue(new Error("model crashed"));
    const s = create(sessionsWith(log));
    s.send("hi");
    await until(() => {
      return log.list().errors.length > 0;
    });
    expect(log.list().errors).toHaveLength(1);
    expect(log.list().errors[0]).toMatchObject({
      source: "session",
      conversationId: s.id,
      device: "pc",
      model: "qwen",
      message: "model crashed",
      detail: { step: "run the turn" },
    });
    expect(s.events.at(-1)).toMatchObject({ type: "error", message: "model crashed" });
  });

  it("writes nothing for a turn that goes well", async () => {
    complete.mockResolvedValue({ role: "assistant", content: "fine" });
    const s = create(sessionsWith(log));
    s.send("hi");
    await until(() => {
      return s.events.some((e) => {
        return e.type === "done";
      });
    });
    expect(log.list().errors).toEqual([]);
  });

  it("does not write when a turn is cancelled", async () => {
    complete.mockImplementation((_model, _messages, _tools, signal) => {
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error("cancelled"));
        });
      });
    });
    const s = create(sessionsWith(log));
    s.send("hi");
    await until(() => {
      return complete.mock.calls.length > 0;
    });
    s.cancel();
    await until(() => {
      return s.events.some((e) => {
        return e.type === "cancelled";
      });
    });
    expect(log.list().errors).toEqual([]);
  });

  it("still shows the error in the conversation when the log itself fails", async () => {
    complete.mockRejectedValue(new Error("model crashed"));
    const broken: ErrorLog = {
      record: () => {
        throw new Error("disk full");
      },
      list: () => {
        return { errors: [] };
      },
    };
    const s = create(sessionsWith(broken));
    s.send("hi");
    await until(() => {
      return s.events.some((e) => {
        return e.type === "error";
      });
    });
    expect(s.events.at(-1)).toMatchObject({ type: "error", message: "model crashed" });
  });
});

describe("failed requests", () => {
  const load = (app: ReturnType<typeof buildApp>, nodeId = "pc", headers: Record<string, string> = {}) => {
    return app.request(`/devices/${nodeId}/models/load`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ model: "qwen" }) });
  };

  it("writes a row for a request the gateway answers with a server error", async () => {
    relay.callModel.mockRejectedValue(new Error("tunnel closed"));
    expect((await load(buildApp())).status).toBe(502);
    const [row] = log.list().errors;
    expect(row).toMatchObject({ source: "device", device: "pc", detail: { method: "POST", path: "/devices/pc/models/load", status: 502 } });
    expect(row?.message).toContain("tunnel closed");
  });

  it("does not write for a client mistake: an unknown device, a bad body, a wrong key", async () => {
    expect((await load(buildApp(), "ghost")).status).toBe(404);
    expect((await buildApp().request("/devices/pc/models/load", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(400);
    expect((await load(buildApp("k"))).status).toBe(401);
    expect(log.list().errors).toEqual([]);
  });

  it("never stores the gateway's own key, even when an error repeats it", async () => {
    const guarded = sqliteErrors(openDatabase(":memory:"), { secrets: ["the-gateway-key-123"] });
    relay.callModel.mockRejectedValue(new Error("refused with the-gateway-key-123"));
    const app = buildApp("the-gateway-key-123", guarded);
    expect((await load(app, "pc", { authorization: "Bearer the-gateway-key-123" })).status).toBe(502);
    const stored = JSON.stringify(guarded.list().errors);
    expect(stored).toContain("refused with");
    expect(stored).not.toContain("the-gateway-key-123");
  });
});

describe("GET /errors", () => {
  const get = (app: ReturnType<typeof buildApp>, query = "", headers: Record<string, string> = {}) => {
    return app.request(`/errors${query}`, { headers });
  };
  const messages = async (res: Response): Promise<string[]> => {
    const body = (await res.json()) as { errors: { message: string }[] };
    return body.errors.map((e) => {
      return e.message;
    });
  };

  beforeEach(() => {
    log.record({ source: "session", conversationId: "a", device: "pc", message: "one" }, 1000);
    log.record({ source: "device", conversationId: "b", device: "pc", message: "two" }, 2000);
    log.record({ source: "session", conversationId: "b", device: "laptop", message: "three" }, 3000);
  });

  it("needs the key", async () => {
    const app = buildApp("k");
    expect((await get(app)).status).toBe(401);
    expect((await get(app, "", { authorization: "Bearer wrong" })).status).toBe(401);
    expect((await get(app, "", { authorization: "Bearer k" })).status).toBe(200);
  });

  it("lists newest first", async () => {
    expect(await messages(await get(buildApp()))).toEqual(["three", "two", "one"]);
  });

  it("filters by conversation, device, source and time", async () => {
    const app = buildApp();
    expect(await messages(await get(app, "?conversation=b"))).toEqual(["three", "two"]);
    expect(await messages(await get(app, "?device=pc"))).toEqual(["two", "one"]);
    expect(await messages(await get(app, "?source=session"))).toEqual(["three", "one"]);
    expect(await messages(await get(app, "?since=2000"))).toEqual(["three", "two"]);
    expect(await messages(await get(app, "?until=2000"))).toEqual(["two", "one"]);
    expect(await messages(await get(app, "?conversation=b&source=device"))).toEqual(["two"]);
  });

  it("pages with limit and before", async () => {
    const app = buildApp();
    const first = (await (await get(app, "?limit=2")).json()) as { errors: { message: string }[]; next?: number };
    expect(first.errors.map((e) => {
      return e.message;
    })).toEqual(["three", "two"]);
    expect(first.next).toBeDefined();
    const second = (await (await get(app, `?limit=2&before=${first.next}`)).json()) as { errors: { message: string }[]; next?: number };
    expect(second.errors.map((e) => {
      return e.message;
    })).toEqual(["one"]);
    expect(second.next).toBeUndefined();
  });

  it("refuses an unknown source and a number that is not one", async () => {
    const app = buildApp();
    expect((await get(app, "?source=moon")).status).toBe(400);
    expect((await get(app, "?limit=lots")).status).toBe(400);
    expect((await get(app, "?since=")).status).toBe(400);
  });

  it("answers an empty list when the gateway has no log", async () => {
    const res = await get(buildApp(undefined, null));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ errors: [] });
  });
});
