import http from "node:http";
import type { AddressInfo } from "node:net";

// A gateway just real enough for the desktop app's smoke test: it answers the app's check of an address and key (`GET /nodes`) and serves
// one page for the window to load. It lists no devices, and refuses the agent's tunnel, so nothing here depends on a real gateway.

export interface StandInGateway {
  url: string;
  // What the app asked of it, in order, as `METHOD /path`.
  requests: string[];
  close: () => Promise<void>;
}

const PAGE = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Stand-in gateway</title></head><body><h1>Stand-in gateway</h1></body></html>";

export const startStandInGateway = async (key: string): Promise<StandInGateway> => {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(`${req.method ?? "GET"} ${req.url ?? "/"}`);
    if (req.url === "/nodes") {
      if (req.headers.authorization !== `Bearer ${key}`) {
        res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "unauthorized" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" }).end("[]");
      return;
    }
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
      return;
    }
    res.writeHead(404).end();
  });
  // The agent the app starts tries to open a tunnel; it is turned away, and the agent tries again later.
  server.on("upgrade", (_req, socket) => {
    socket.destroy();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    close: () => {
      return new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      });
    },
  };
};
