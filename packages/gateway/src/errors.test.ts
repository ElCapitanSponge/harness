import { describe, expect, it } from "vitest";
import { DEFAULT_PAGE, KEEP_MS, KEEP_ROWS, MAX_DETAIL, MAX_MESSAGE, MAX_PAGE, redact, sqliteErrors } from "./errors.js";
import { openDatabase } from "./sqlite.js";

const setup = (secrets: string[] = []) => {
  const db = openDatabase(":memory:");
  return { db, log: sqliteErrors(db, { secrets }) };
};

describe("the error log", () => {
  it("keeps what an error says and where it came from, newest first", () => {
    const { log } = setup();
    log.record({ source: "session", conversationId: "c1", device: "pc", model: "qwen", message: "first", detail: { step: "model call", status: 500 } }, 1000);
    log.record({ source: "routing", message: "second" }, 2000);
    const page = log.list();
    expect(page.errors.map((e) => {
      return e.message;
    })).toEqual(["second", "first"]);
    expect(page.errors[1]).toMatchObject({ source: "session", conversationId: "c1", device: "pc", model: "qwen", time: 1000, detail: { step: "model call", status: 500 } });
    expect(page.errors[0]?.conversationId).toBeUndefined();
    expect(page.next).toBeUndefined();
  });

  it("filters by conversation, device, source and time", () => {
    const { log } = setup();
    log.record({ source: "session", conversationId: "a", device: "pc", message: "one" }, 1000);
    log.record({ source: "device", conversationId: "b", device: "pc", tool: "read_file", message: "two" }, 2000);
    log.record({ source: "session", conversationId: "b", device: "laptop", message: "three" }, 3000);
    const messages = (query: Parameters<typeof log.list>[0]): string[] => {
      return log.list(query).errors.map((e) => {
        return e.message;
      });
    };
    expect(messages({ conversation: "b" })).toEqual(["three", "two"]);
    expect(messages({ device: "pc" })).toEqual(["two", "one"]);
    expect(messages({ source: "session" })).toEqual(["three", "one"]);
    expect(messages({ since: 2000 })).toEqual(["three", "two"]);
    expect(messages({ until: 2000 })).toEqual(["two", "one"]);
    expect(messages({ conversation: "b", device: "pc", source: "device" })).toEqual(["two"]);
    expect(messages({ conversation: "nobody" })).toEqual([]);
  });

  it("pages, newest first, until the last page has no next", () => {
    const { log } = setup();
    for (let i = 1; i <= 5; i++) {
      log.record({ source: "gateway", message: `e${i}` }, i * 1000);
    }
    const first = log.list({ limit: 2 });
    expect(first.errors.map((e) => {
      return e.message;
    })).toEqual(["e5", "e4"]);
    expect(first.next).toBeDefined();
    const second = log.list({ limit: 2, before: first.next });
    expect(second.errors.map((e) => {
      return e.message;
    })).toEqual(["e3", "e2"]);
    const third = log.list({ limit: 2, before: second.next });
    expect(third.errors.map((e) => {
      return e.message;
    })).toEqual(["e1"]);
    expect(third.next).toBeUndefined();
  });

  it("uses a default page size and never more than the largest", () => {
    const { log } = setup();
    for (let i = 0; i < MAX_PAGE + 10; i++) {
      log.record({ source: "gateway", message: `e${i}` }, 1000 + i);
    }
    expect(log.list().errors).toHaveLength(DEFAULT_PAGE);
    expect(log.list({ limit: 100_000 }).errors).toHaveLength(MAX_PAGE);
    expect(log.list({ limit: 0 }).errors).toHaveLength(DEFAULT_PAGE);
  });

  it("keeps an error after its conversation is deleted", () => {
    const { db, log } = setup();
    log.record({ source: "session", conversationId: "gone", message: "still here" }, 1000);
    db.prepare("DELETE FROM conversations WHERE id = ?").run("gone");
    expect(log.list({ conversation: "gone" }).errors).toHaveLength(1);
  });
});

describe("redaction", () => {
  it("removes bearer tokens, well-known key prefixes and secret-looking settings", () => {
    expect(redact("401 with Authorization: Bearer abcdef1234567890")).not.toContain("abcdef1234567890");
    expect(redact("key sk-abcdefghij1234567890 rejected")).not.toContain("abcdefghij1234567890");
    expect(redact("push failed for ghp_abcdefghij1234567890")).not.toContain("abcdefghij1234567890");
    expect(redact("GET /v1?api_key=hunter2hunter2&x=1")).toBe("GET /v1?api_key=[redacted]&x=1");
    expect(redact("{\"password\": \"hunter2\"}")).not.toContain("hunter2");
    expect(redact("HARNESS_API_KEY=topsecretvalue")).not.toContain("topsecretvalue");
  });

  it("leaves ordinary text alone", () => {
    const text = "connect ECONNREFUSED 127.0.0.1:1234 while loading qwen3-coder";
    expect(redact(text)).toBe(text);
  });

  it("removes the gateway's own key wherever it appears, in the message and the detail", () => {
    const { log } = setup(["my-gateway-key-123"]);
    log.record({ source: "gateway", message: "bad header my-gateway-key-123", detail: { header: "x my-gateway-key-123" }, tool: "my-gateway-key-123" }, 1000);
    const stored = JSON.stringify(log.list().errors);
    expect(stored).not.toContain("my-gateway-key-123");
    expect(stored).toContain("[redacted]");
  });
});

describe("length caps", () => {
  it("shortens a long message", () => {
    const { log } = setup();
    log.record({ source: "session", message: "x".repeat(MAX_MESSAGE * 3) }, 1000);
    const message = log.list().errors[0]?.message ?? "";
    expect(message.length).toBeLessThan(MAX_MESSAGE + 50);
    expect(message.endsWith("(shortened)")).toBe(true);
  });

  it("keeps a long detail as a shortened piece, not whole", () => {
    const { log } = setup();
    log.record({ source: "session", message: "m", detail: { stack: "line\n".repeat(5000) } }, 1000);
    const detail = log.list().errors[0]?.detail;
    expect(JSON.stringify(detail).length).toBeLessThan(MAX_DETAIL * 2);
    expect(detail).toHaveProperty("truncated");
  });
});

describe("pruning", () => {
  it("drops errors older than 30 days", () => {
    const { log } = setup();
    const now = 100 * 86_400_000;
    log.record({ source: "gateway", message: "old" }, now - KEEP_MS - 1);
    log.record({ source: "gateway", message: "fresh" }, now - 1000);
    log.record({ source: "gateway", message: "newest" }, now);
    expect(log.list().errors.map((e) => {
      return e.message;
    })).toEqual(["newest", "fresh"]);
  });

  it("keeps only the newest 5,000", () => {
    const { db, log } = setup();
    const now = 100 * 86_400_000;
    for (let i = 0; i < KEEP_ROWS + 25; i++) {
      log.record({ source: "gateway", message: `e${i}` }, now);
    }
    expect((db.prepare("SELECT COUNT(*) AS n FROM errors").get() as { n: number }).n).toBe(KEEP_ROWS);
    expect(log.list().errors[0]?.message).toBe(`e${KEEP_ROWS + 24}`);
    expect(db.prepare("SELECT 1 FROM errors WHERE message = 'e24'").get()).toBeUndefined();
  });
});
