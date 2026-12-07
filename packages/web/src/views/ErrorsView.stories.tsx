import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import type { Seed } from "../../.storybook/preview";
import type { ErrorPage } from "@/lib/types";
import { ErrorsView } from "./ErrorsView";

export default { title: "Pages/Errors", parameters: { layout: "padded" } } satisfies Meta;

const NOW = Date.now();

const page: ErrorPage = {
  errors: [
    {
      id: 3,
      time: NOW - 60_000,
      source: "device",
      device: "anakin",
      message: "POST /devices/anakin/models/load answered 502: device anakin failed: tunnel closed",
      detail: { method: "POST", path: "/devices/anakin/models/load", status: 502 },
    },
    {
      id: 2,
      time: NOW - 3_600_000,
      source: "routing",
      conversationId: "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
      device: "anakin",
      model: "qwen3-coder-30b",
      message: "The skill \"review\" could not be loaded.",
      detail: { step: "prepare the turn" },
    },
    {
      id: 1,
      time: NOW - 86_400_000 * 2,
      source: "session",
      conversationId: "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
      device: "anakin",
      model: "qwen3-coder-30b",
      message: "model crashed",
      detail: { step: "run the turn", stack: "Error: model crashed\n    at complete (sessions.ts:1)" },
    },
  ],
};

const seed = (data: unknown): { seed: Seed } => {
  return { seed: { queries: [[["errors", { range: "all" }], data]] } };
};

const pages = (...list: ErrorPage[]) => {
  return { pages: list, pageParams: list.map(() => {
    return undefined;
  }) };
};

export const ListAndDetail: StoryObj = {
  parameters: seed(pages(page)),
  render: () => {
    return <ErrorsView />;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = await canvas.findByRole("list", { name: "Errors" });
    await expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    await expect(canvas.getByText("Choose an error to read it.")).toBeVisible();

    // Opening one shows what it says, where it came from, and what can be done with it.
    await userEvent.click(within(list).getByRole("button", { name: /model crashed/ }));
    const detail = canvas.getByRole("region", { name: "Error detail" });
    await expect(within(detail).getByText("model crashed")).toBeVisible();
    await expect(within(detail).getByText("qwen3-coder-30b")).toBeVisible();
    await expect(within(detail).getByRole("button", { name: "Copy as markdown" })).toBeEnabled();
    await expect(within(detail).getByRole("link", { name: "Open the conversation" })).toHaveAttribute("href", "/c/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d");

    // An error with no conversation has nothing to open.
    await userEvent.click(within(list).getByRole("button", { name: /tunnel closed/ }));
    await expect(within(canvas.getByRole("region", { name: "Error detail" })).queryByRole("link", { name: "Open the conversation" })).toBeNull();
  },
};

export const MoreToShow: StoryObj = {
  parameters: seed({ pages: [{ ...page, next: 1 }], pageParams: [undefined] }),
  render: () => {
    return <ErrorsView />;
  },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("button", { name: "Show older" })).toBeEnabled();
  },
};

export const OnAPhone: StoryObj = {
  globals: { viewport: { value: "phone", isRotated: false } },
  parameters: seed(pages(page)),
  render: () => {
    return <ErrorsView />;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: /model crashed/ }));
    // The one opened replaces the list, with a way back.
    await expect(canvas.getByRole("button", { name: "Back to the list" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Back to the list" }));
    await expect(canvas.queryByRole("region", { name: "Error detail" })).toBeNull();
    await expect(canvas.getByRole("list", { name: "Errors" })).toBeVisible();
  },
};

export const NothingRecorded: StoryObj = {
  parameters: seed(pages({ errors: [] })),
  render: () => {
    return <ErrorsView />;
  },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText("No errors recorded.")).toBeVisible();
  },
};
