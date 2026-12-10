import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStandInGateway, type StandInGateway } from "./stand-in-gateway.js";

// Launches the built desktop app (run `pnpm test:desktop`, which builds it first) against a stand-in gateway, and drives every channel
// between the page and the main process. The steps depend on each other and run in order: the first run of the app asks for a gateway,
// and the rest use the window that opens once one is saved.
//
// Nothing real is touched: the app gets its own user-data folder and home folder, the stand-in gateway is the only gateway it knows, and
// the system's file and folder dialogs are replaced in the main process.
//
// What it cannot read back: the tray (its tooltip and menu) and, on Windows, the icon over the taskbar button. Those are set by the same
// handler that sets the badge count, which is read back where the system allows it.

const desktopDir = path.resolve(import.meta.dirname, "../..");
const mainFile = path.join(desktopDir, "dist", "main.cjs");
const mainSource = path.join(desktopDir, "src", "main.ts");
const KEY = "smoke-test-key-4f1c";

const electronPath = createRequire(import.meta.url)("electron") as string;

const sleep = (ms: number): Promise<void> => {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
};

const cleanEnv = (extra: Record<string, string>): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return { ...env, ...extra };
};

let root: string;
let userData: string;
let gateway: StandInGateway;
let app: ElectronApplication;
let connect: Page;
let main: Page;
let nodeId = "";
// Whether the app was started, so a launch that failed does not also fail the clean-up.
let launched = false;
// The channels a step has driven, checked at the end against the ones main.ts registers.
const exercised = new Set<string>();

const windowTitled = async (title: string): Promise<Page> => {
  for (let i = 0; i < 200; i++) {
    for (const page of app.windows()) {
      const found = await page.title().catch(() => {
        return undefined;
      });
      if (found === title) {
        return page;
      }
    }
    await sleep(100);
  }
  throw new Error(`no window titled "${title}"`);
};

// Replaces the system dialog, in the main process, with one that answers as given.
const stubDialog = async (result: { canceled: boolean; filePaths: string[] }): Promise<void> => {
  await app.evaluate(({ dialog }, answer) => {
    Reflect.set(dialog, "showOpenDialog", () => {
      return Promise.resolve(answer);
    });
  }, result);
};

const gatewayWindowVisible = (): Promise<boolean> => {
  return app.evaluate(({ BrowserWindow }, url) => {
    return BrowserWindow.getAllWindows().some((w) => {
      return w.isVisible() && w.webContents.getURL().startsWith(url);
    });
  }, gateway.url);
};

beforeAll(async () => {
  await fs.access(mainFile).catch(() => {
    throw new Error("the app is not built: run `pnpm test:desktop`, which builds it first");
  });
  root = await fs.mkdtemp(path.join(os.tmpdir(), "torii-smoke-"));
  userData = path.join(root, "user-data");
  const home = path.join(root, "home");
  await fs.mkdir(home, { recursive: true });
  gateway = await startStandInGateway(KEY);
  app = await electron.launch({
    executablePath: electronPath,
    cwd: desktopDir,
    timeout: 30_000,
    args: [
      mainFile,
      `--user-data-dir=${userData}`,
      // A CI machine has no sandbox helper set up and no credential store; this keeps the run the same everywhere.
      ...(process.platform === "linux" ? ["--no-sandbox", "--password-store=basic"] : []),
    ],
    env: cleanEnv({
      HOME: home,
      USERPROFILE: home,
      APPDATA: path.join(home, "AppData", "Roaming"),
      LOCALAPPDATA: path.join(home, "AppData", "Local"),
      XDG_CONFIG_HOME: path.join(home, ".config"),
      XDG_DATA_HOME: path.join(home, ".local", "share"),
    }),
  });
  launched = true;
});

afterAll(async () => {
  if (launched) {
    await app.close().catch(() => {
      return undefined;
    });
  }
  await gateway.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("the desktop app's channels, in the order a person meets them", () => {
  it("asks for a gateway on first run, on a page that can only change the gateway", async () => {
    connect = await windowTitled("Connect to your gateway");
    const initial = await connect.evaluate<{ gatewayUrl: string; nodeId: string }>("window.toriiConnect.initial()");
    exercised.add("connect:initial");
    expect(initial.gatewayUrl).toBe("");
    expect(initial.nodeId).not.toBe("");
    nodeId = initial.nodeId;
    // The page that picks the gateway has its own bridge, and nothing of the other one.
    expect(await connect.evaluate("typeof window.torii")).toBe("undefined");
  });

  it("says why a wrong key is refused, and saves nothing", async () => {
    await connect.fill("#url", gateway.url);
    await connect.fill("#key", "not-the-key");
    await connect.click("#go");
    await expect.poll(() => {
      return connect.textContent("#error");
    }).toBe("The gateway rejected that key.");
    exercised.add("connect:save");
    await expect(fs.access(path.join(userData, "desktop.json"))).rejects.toThrow();
  });

  it("saves the right key, closes the connect page and loads the gateway's page", async () => {
    await connect.fill("#key", KEY);
    await connect.click("#go");
    main = await windowTitled("Stand-in gateway");
    await expect.poll(() => {
      return connect.isClosed();
    }).toBe(true);
    const saved = await fs.readFile(path.join(userData, "desktop.json"), "utf8");
    expect(JSON.parse(saved)).toMatchObject({ gatewayUrl: gateway.url, nodeId });
    // The key is kept only as the credential store holds it, never as text.
    expect(saved).not.toContain(KEY);
    expect(gateway.requests).toContain("GET /nodes");
    expect(gateway.requests).toContain("GET /");
  });

  it("gives the page the bridge and nothing else", async () => {
    expect(await main.evaluate<string[]>("Object.keys(window.torii).sort()")).toEqual([
      "agent", "desktop", "focus", "nodeId", "pickFiles", "pickFolder", "platform", "setNeedsYou", "version",
    ]);
    expect(await main.evaluate("window.torii.desktop")).toBe(true);
    expect(await main.evaluate("window.torii.nodeId")).toBe(nodeId);
    expect(await main.evaluate("window.torii.platform")).toBe(process.platform);
    expect(await main.evaluate<string>("window.torii.version")).not.toBe("");
    // What the app knows at start-up reaches the page: it is signed in with the key, as if it had been typed.
    expect(await main.evaluate("sessionStorage.getItem('harness-key')")).toBe(KEY);
    exercised.add("torii:boot");
    // The channels the page may not use are not there to be used: no connect bridge, and none of Electron or Node.
    for (const name of ["toriiConnect", "require", "process", "ipcRenderer", "electron"]) {
      expect(await main.evaluate(`typeof window.${name}`)).toBe("undefined");
    }
  });

  it("opens the folder picker and returns what was chosen, or nothing when cancelled", async () => {
    const folder = path.join(root, "project");
    await fs.mkdir(folder);
    await stubDialog({ canceled: false, filePaths: [folder] });
    expect(await main.evaluate("window.torii.pickFolder()")).toBe(folder);
    await stubDialog({ canceled: true, filePaths: [] });
    expect(await main.evaluate("window.torii.pickFolder()")).toBeUndefined();
    exercised.add("torii:pick-folder");
  });

  it("reads the files that were picked as text, and says why one cannot be", async () => {
    const notes = path.join(root, "notes.txt");
    const blob = path.join(root, "blob.bin");
    await fs.writeFile(notes, "hello from the smoke test");
    await fs.writeFile(blob, Buffer.from([1, 2, 0, 3]));
    await stubDialog({ canceled: false, filePaths: [notes, blob] });
    const picked = await main.evaluate<{ name: string; content?: string; problem?: string }[]>("window.torii.pickFiles()");
    expect(picked).toHaveLength(2);
    expect(picked[0]).toMatchObject({ name: "notes.txt", content: "hello from the smoke test" });
    expect(picked[1]?.name).toBe("blob.bin");
    expect(picked[1]?.problem).toContain("binary");
    await stubDialog({ canceled: true, filePaths: [] });
    expect(await main.evaluate("window.torii.pickFiles()")).toEqual([]);
    exercised.add("torii:pick-files");
  });

  it("sets and clears the count of conversations that need the person", async () => {
    const badge = (): Promise<number> => {
      return app.evaluate(({ app: electronApp }) => {
        return electronApp.getBadgeCount();
      });
    };
    await main.evaluate("window.torii.setNeedsYou(3)");
    // macOS keeps the count to be read back. Linux has one only where a launcher shows it (a CI machine has none), and Windows draws an
    // icon over the taskbar button that cannot be read from here; on those the call is checked only to complete without an error.
    const readable = process.platform === "darwin";
    if (readable) {
      expect(await badge()).toBe(3);
    }
    // Anything but a count is taken as none.
    await main.evaluate("window.torii.setNeedsYou('many')");
    if (readable) {
      expect(await badge()).toBe(0);
    }
    await main.evaluate("window.torii.setNeedsYou(0)");
    exercised.add("torii:needs-you");
  });

  it("brings the window back when the page asks for focus", async () => {
    await app.evaluate(({ BrowserWindow }, url) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (w.webContents.getURL().startsWith(url)) {
          w.hide();
        }
      }
    }, gateway.url);
    expect(await gatewayWindowVisible()).toBe(false);
    await main.evaluate("window.torii.focus()");
    await expect.poll(gatewayWindowVisible).toBe(true);
    exercised.add("torii:focus");
  });

  it("stops and starts this machine's agent when the page asks", async () => {
    const state = (): Promise<string> => {
      return main.evaluate<string>("window.torii.agent.state()");
    };
    // Saving the gateway started it.
    expect(["starting", "running", "connected"]).toContain(await state());
    exercised.add("torii:agent-state");
    await main.evaluate("window.torii.agent.stop()");
    expect(await state()).toBe("stopped");
    exercised.add("torii:agent-stop");
    await main.evaluate("window.torii.agent.start()");
    expect(["starting", "running", "connected"]).toContain(await state());
    exercised.add("torii:agent-start");
    await main.evaluate("window.torii.agent.stop()");
    expect(await state()).toBe("stopped");
  });

  it("has driven every channel the main process registers", async () => {
    const source = await fs.readFile(mainSource, "utf8");
    const registered = [...source.matchAll(/ipcMain\.(?:on|handle)\(\s*"([^"]+)"/g)].map((m) => {
      return m[1] ?? "";
    });
    expect(registered.length).toBeGreaterThan(0);
    // A channel added to main.ts without a step above fails here, so none goes unchecked.
    expect([...exercised].sort()).toEqual([...new Set(registered)].sort());
  });
});
