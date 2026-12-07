import { describe, expect, it } from "vitest";
import { errorMarkdown } from "./errorlog";

const error = { id: 1, time: Date.UTC(2026, 11, 7, 8, 13, 24), source: "session" as const, message: "model crashed" };

describe("errorMarkdown", () => {
  it("names the source and time, lists what is known, and fences the message", () => {
    const text = errorMarkdown({ ...error, conversationId: "c1", device: "pc", model: "qwen", tool: "read_file" });
    expect(text).toBe([
      "### session error, 2026-12-07T08:13:24.000Z",
      "",
      "- Conversation: c1",
      "- Device: pc",
      "- Model: qwen",
      "- Tool: read_file",
      "",
      "```text",
      "model crashed",
      "```",
    ].join("\n"));
  });

  it("leaves out what is not known", () => {
    const text = errorMarkdown(error);
    expect(text).not.toContain("Conversation");
    expect(text).not.toContain("Detail");
  });

  it("adds the detail as JSON", () => {
    const text = errorMarkdown({ ...error, detail: { step: "run the turn", status: 500 } });
    expect(text).toContain("Detail:");
    expect(text).toContain("```json\n{\n  \"step\": \"run the turn\",\n  \"status\": 500\n}\n```");
  });

  it("uses a longer fence when the text holds backticks, so it cannot break out", () => {
    const text = errorMarkdown({ ...error, message: "bad ```code``` here" });
    expect(text).toContain("````text\nbad ```code``` here\n````");
  });
});
