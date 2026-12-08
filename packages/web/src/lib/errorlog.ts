import type { ErrorRecord } from "./types";

// A code fence long enough that nothing inside the text can close it.
const fence = (text: string, language = "text"): string => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => {
    return run.length;
  }));
  const ticks = "`".repeat(Math.max(3, longest + 1));
  return `${ticks}${language}\n${text}\n${ticks}`;
};

// One error as markdown, to paste into an issue or a chat.
export const errorMarkdown = (error: ErrorRecord): string => {
  const lines = [`### ${error.source} error, ${new Date(error.time).toISOString()}`, ""];
  const facts: [string, string | undefined][] = [
    ["Conversation", error.conversationId],
    ["Device", error.device],
    ["Model", error.model],
    ["Tool", error.tool],
  ];
  for (const [label, value] of facts) {
    if (value) {
      lines.push(`- ${label}: ${value}`);
    }
  }
  lines.push("", fence(error.message));
  if (error.detail) {
    lines.push("", "Detail:", "", fence(JSON.stringify(error.detail, null, 2), "json"));
  }
  return lines.join("\n");
};

// The ranges the Errors view can be narrowed to, in milliseconds back from now.
export const ERROR_RANGES = [
  { value: "all", label: "All time", ms: 0 },
  { value: "hour", label: "Last hour", ms: 3_600_000 },
  { value: "day", label: "Last 24 hours", ms: 86_400_000 },
  { value: "week", label: "Last 7 days", ms: 7 * 86_400_000 },
] as const;

export type ErrorRange = (typeof ERROR_RANGES)[number]["value"];
