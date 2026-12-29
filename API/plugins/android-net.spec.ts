import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { fetchScript } from "./android-net";

const servers: http.Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((r) => server.close(r))));
});

describe("fetchScript 重定向策略", () => {
  it("默认跟随重定向，传 redirect=error 时拒绝跳转", async () => {
    const server = http.createServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { Location: "/script.js" });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end("// ok");
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    await expect(fetchScript(`http://127.0.0.1:${port}/redirect`)).resolves.toBe("// ok");
    await expect(fetchScript(`http://127.0.0.1:${port}/redirect`, "error")).rejects.toThrow(
      /too many redirects/,
    );
  });
});
