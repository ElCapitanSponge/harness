import type { DatabaseSync } from "node:sqlite";
import { ERROR_SOURCES, type ErrorPage, type ErrorRecord, type ErrorSource } from "@harness/core";

// The types are shared with the web app, so they live in core.
export { ERROR_SOURCES };
export type { ErrorPage, ErrorRecord, ErrorSource };

// What is passed in to be kept. Everything but the source and the message is optional, since not every error has a conversation or a tool.
export interface ErrorEntry {
  source: ErrorSource;
  conversationId?: string;
  device?: string;
  model?: string;
  tool?: string;
  message: string;
  // Step, status, stack and the like. Never file contents or whole prompts.
  detail?: Record<string, unknown>;
}

export interface ErrorQuery {
  conversation?: string;
  device?: string;
  source?: ErrorSource;
  // Times in milliseconds since the epoch, both ends included.
  since?: number;
  until?: number;
  // Page size, and the `next` of the page before.
  limit?: number;
  before?: number;
}

export interface ErrorLog {
  record(entry: ErrorEntry, now?: number): void;
  list(query?: ErrorQuery): ErrorPage;
}

export const MAX_MESSAGE = 2000;
export const MAX_DETAIL = 4000;
export const KEEP_ROWS = 5000;
export const KEEP_MS = 30 * 86_400_000;
export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;

const REDACTED = "[redacted]";

// Patterns for what must not be kept: bearer tokens, well-known key prefixes, and `key=value` pairs whose name says they are secret.
const SECRET_PATTERNS: { pattern: RegExp; replace: string }[] = [
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, replace: `Bearer ${REDACTED}` },
  { pattern: /\b(?:sk|pk|ghp|gho|ghu|ghs|github_pat|xox[abp])[-_][A-Za-z0-9_-]{10,}/g, replace: REDACTED },
  { pattern: /((?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|authorization)["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi, replace: `$1${REDACTED}` },
];

// Removes keys and tokens from text, and anything in `secrets` (such as the gateway's own key) wherever it appears.
export const redact = (text: string, secrets: string[] = []): string => {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 4) {
      out = out.split(secret).join(REDACTED);
    }
  }
  for (const { pattern, replace } of SECRET_PATTERNS) {
    out = out.replace(pattern, replace);
  }
  return out;
};

const cap = (text: string, max: number): string => {
  return text.length > max ? `${text.slice(0, max)}... (shortened)` : text;
};

interface Row {
  id: number;
  time: number;
  source: string;
  conversation_id: string | null;
  device: string | null;
  model: string | null;
  tool: string | null;
  message: string;
  detail: string | null;
}

const isSource = (value: string): value is ErrorSource => {
  return ERROR_SOURCES.some((s) => {
    return s === value;
  });
};

const parseDetail = (text: string | null): Record<string, unknown> | undefined => {
  if (text === null) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

const toRecord = (row: Row): ErrorRecord => {
  const detail = parseDetail(row.detail);
  return {
    id: row.id,
    time: row.time,
    source: isSource(row.source) ? row.source : "gateway",
    ...(row.conversation_id === null ? {} : { conversationId: row.conversation_id }),
    ...(row.device === null ? {} : { device: row.device }),
    ...(row.model === null ? {} : { model: row.model }),
    ...(row.tool === null ? {} : { tool: row.tool }),
    message: row.message,
    ...(detail === undefined ? {} : { detail }),
  };
};

// The error log, in the gateway's database. Errors are redacted and shortened before they are stored, and old ones are dropped: those
// older than 30 days, and all but the newest 5,000. A row outlives its conversation, so a deleted chat still leaves its errors.
export const sqliteErrors = (db: DatabaseSync, options: { secrets?: string[] } = {}): ErrorLog => {
  const secrets = options.secrets ?? [];
  const insert = db.prepare(
    "INSERT INTO errors (time, source, conversation_id, device, model, tool, message, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const dropOld = db.prepare("DELETE FROM errors WHERE time < ?");
  // Ids only go up, so the newest 5,000 rows are those within 5,000 of the one just added; this costs an index lookup, not a count.
  const dropExtra = db.prepare("DELETE FROM errors WHERE id <= ?");

  const clean = (text: string | undefined, max: number): string | null => {
    return text === undefined || text === "" ? null : cap(redact(text, secrets), max);
  };

  return {
    record(entry, now = Date.now()) {
      let detail: string | null = null;
      if (entry.detail !== undefined) {
        const text = redact(JSON.stringify(entry.detail), secrets);
        detail = text.length > MAX_DETAIL ? JSON.stringify({ truncated: text.slice(0, MAX_DETAIL) }) : text;
      }
      const added = insert.run(
        now,
        entry.source,
        entry.conversationId ?? null,
        clean(entry.device, 200),
        clean(entry.model, 200),
        clean(entry.tool, 200),
        cap(redact(entry.message, secrets), MAX_MESSAGE),
        detail,
      );
      dropOld.run(now - KEEP_MS);
      dropExtra.run(Number(added.lastInsertRowid) - KEEP_ROWS);
    },

    list(query = {}) {
      const where: string[] = [];
      const params: (string | number)[] = [];
      if (query.conversation !== undefined) {
        where.push("conversation_id = ?");
        params.push(query.conversation);
      }
      if (query.device !== undefined) {
        where.push("device = ?");
        params.push(query.device);
      }
      if (query.source !== undefined) {
        where.push("source = ?");
        params.push(query.source);
      }
      if (query.since !== undefined) {
        where.push("time >= ?");
        params.push(query.since);
      }
      if (query.until !== undefined) {
        where.push("time <= ?");
        params.push(query.until);
      }
      if (query.before !== undefined) {
        where.push("id < ?");
        params.push(query.before);
      }
      const limit = Math.min(Math.max(Math.trunc(query.limit ?? DEFAULT_PAGE) || DEFAULT_PAGE, 1), MAX_PAGE);
      const sql = `SELECT * FROM errors ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`;
      // One more than a page, to know whether there is another.
      const rows = db.prepare(sql).all(...params, limit + 1) as unknown as Row[];
      const page = rows.slice(0, limit).map(toRecord);
      const last = page[page.length - 1];
      return { errors: page, ...(rows.length > limit && last ? { next: last.id } : {}) };
    },
  };
};
