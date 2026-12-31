import { mkdtempSync, readFileSync, rmSync } from "fs";
import http from "http";
import os from "os";
import path from "path";
import { gzipSync } from "zlib";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isExplicitLabel, stripExplicitLabel } from "@shared/utils/explicit";
import type { Track } from "@shared/types/player";
import { resolveQQMusicLyricLookupId } from "@shared/utils/lyric";
import { normalizeKugouCommentPage, normalizeQQMusicCommentPage } from "./comments";

const httpMockHolder = vi.hoisted(() => ({
  realRequest: null as null | typeof import("./http").nodeHttpRequest,
}));

vi.mock("./http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./http")>();
  httpMockHolder.realRequest = actual.nodeHttpRequest;
  return {
    ...actual,
    nodeHttpRequest: vi.fn((...args: Parameters<typeof actual.nodeHttpRequest>) =>
      actual.nodeHttpRequest(...args),
    ),
  };
});

import {
  createCancelToken,
  hasOwn,
  nodeHttpRequest,
  parseCookieString,
  randomUuidV4,
  type NodeHttpResponse,
} from "./http";
import { callKugou } from "./kugou";
import { cleanKgResponse, signKey, signatureAndroidParams } from "./kugou/core/crypto";
import { fetchAllPages } from "./kugou/core/pagination";
import { refreshKugouSession } from "./kugou/core/session";
import { normalizeKGSong } from "./kugou/core/song";
import kgAlbum from "./kugou/modules/album";
import kgArtist from "./kugou/modules/artist";
import kgPlaylist from "./kugou/modules/playlist";
import kgSearch from "./kugou/modules/search";
import kgUserDetail from "./kugou/modules/user_detail";
import kgSongUrl from "./kugou/modules/song_url";
import { callQQMusic, clearQQMusicCache } from "./qqmusic";
import { credentialToSession, sessionToCookieHeader } from "./qqmusic/core/credential";
import {
  clearQQMusicCookies,
  getQQMusicCookies,
  refreshQMCredential,
  replaceQQMusicCookies as replaceQMCookiesViaRequest,
} from "./qqmusic/core/request";
import { normalizeQMSong } from "./qqmusic/core/song";
import { normalizeQQMusicVip } from "./qqmusic/core/vip";
import { login_qr_check } from "./qqmusic/modules/login_qr";
import qmUserDetail from "./qqmusic/modules/user_detail";
import {
  clearSessionCookies,
  getQQMusicSessionGeneration,
  getSessionCookies,
  replaceQQMusicCookies,
  saveSessionCookies,
} from "./sessions";

const resetRealHttp = () => {
  if (httpMockHolder.realRequest) {
    vi.mocked(nodeHttpRequest).mockImplementation((...args) =>
      httpMockHolder.realRequest!(...args),
    );
  }
};

const makeJsonResponse = (
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
): NodeHttpResponse => {
  const text = JSON.stringify(data);
  const buffer = Buffer.from(text, "utf8");
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    setCookies: [],
    buffer,
    text: () => text,
    json: <T = unknown>() => JSON.parse(text) as T,
  };
};

const makeTextResponse = (
  text: string,
  status = 200,
  headers: Record<string, string> = {},
  setCookies: string[] = [],
): NodeHttpResponse => {
  const buffer = Buffer.from(text, "utf8");
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    setCookies,
    buffer,
    text: () => text,
    json: <T = unknown>() => JSON.parse(text) as T,
  };
};

describe("API/apis/http (Node 12 兼容层)", () => {
  let server: http.Server;
  let otherServer: http.Server;
  let baseUrl = "";
  let otherBaseUrl = "";

  beforeEach(() => {
    resetRealHttp();
  });

  beforeAll(async () => {
    otherServer = http.createServer((req, res) => {
      if (req.url === "/echo-headers") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ method: req.method, headers: req.headers }));
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
    await new Promise<void>((resolve) => otherServer.listen(0, "127.0.0.1", resolve));
    const otherAddr = otherServer.address();
    if (otherAddr && typeof otherAddr === "object") {
      otherBaseUrl = `http://127.0.0.1:${otherAddr.port}`;
    }

    server = http.createServer((req, res) => {
      if (req.url === "/gzip") {
        const body = gzipSync(Buffer.from(JSON.stringify({ ok: true, msg: "你好" }), "utf8"));
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Content-Encoding": "gzip",
          "Set-Cookie": ["qrsig=abc123; Path=/", "p_skey=xyz789; HttpOnly"],
        });
        res.end(body);
        return;
      }
      if (req.url === "/redirect") {
        res.writeHead(302, {
          Location: "/redirect-target?code=TEST_CODE",
          "Set-Cookie": ["skey=from302; Path=/"],
        });
        res.end();
        return;
      }
      if (req.url === "/redirect-target?code=TEST_CODE") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("reached");
        return;
      }
      if (req.url === "/redirect-malformed") {
        res.writeHead(302, { Location: "http://[invalid-host" });
        res.end();
        return;
      }
      if (req.url === "/redirect-cross-origin") {
        res.writeHead(302, { Location: `${otherBaseUrl}/echo-headers` });
        res.end();
        return;
      }
      if (req.url === "/redirect-post-302") {
        req.resume();
        res.writeHead(302, { Location: "/echo-headers" });
        res.end();
        return;
      }
      if (req.url === "/redirect-post-303") {
        req.resume();
        res.writeHead(303, { Location: "/echo-headers" });
        res.end();
        return;
      }
      if (req.url === "/echo-headers") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ method: req.method, headers: req.headers }));
        return;
      }
      if (req.url === "/slow-redirect-1") {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(302, { Location: "/slow-redirect-2" });
            res.end();
          }
        }, 120);
        return;
      }
      if (req.url === "/slow-redirect-2") {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { "Content-Type": "text/plain" });
            res.end("too-late");
          }
        }, 120);
        return;
      }
      if (req.url === "/aborted") {
        res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": "1024" });
        res.write("partial");
        setTimeout(() => {
          res.socket?.destroy();
        }, 20);
        return;
      }
      if (req.url === "/slow") {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200);
            res.end("late");
          }
        }, 500);
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (addr && typeof addr === "object") {
      baseUrl = `http://127.0.0.1:${addr.port}`;
    }
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => otherServer.close(() => resolve()));
  });

  it("支持 gzip 解压与多条 Set-Cookie 提取", async () => {
    const res = await nodeHttpRequest(`${baseUrl}/gzip`);
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(res.json<{ ok: boolean; msg: string }>()).toEqual({ ok: true, msg: "你好" });
    expect(res.setCookies).toHaveLength(2);
    expect(res.setCookies[0]).toContain("qrsig=abc123");
  });

  it("支持 manual 重定向捕获 Location 与 Set-Cookie，以及自动跟随重定向", async () => {
    const manual = await nodeHttpRequest(`${baseUrl}/redirect`, { redirect: "manual" });
    expect(manual.status).toBe(302);
    expect(manual.headers["location"]).toBe("/redirect-target?code=TEST_CODE");
    expect(manual.setCookies[0]).toContain("skey=from302");

    const followed = await nodeHttpRequest(`${baseUrl}/redirect`, { redirect: "follow" });
    expect(followed.status).toBe(200);
    expect(followed.text()).toBe("reached");
  });

  it("[B4] 畸形 Location 头转为 reject Promise，不抛出未捕获同步异常", async () => {
    await expect(
      nodeHttpRequest(`${baseUrl}/redirect-malformed`, { redirect: "follow" }),
    ).rejects.toThrow(/Invalid redirect Location/i);
  });

  it("[B4] 跨源重定向剥离敏感认证头（不区分大小写），保留普通头", async () => {
    const res = await nodeHttpRequest(`${baseUrl}/redirect-cross-origin`, {
      headers: {
        COOKIE: "secret=1",
        Authorization: "Bearer tok",
        "Proxy-Authorization": "Basic xyz",
        "X-Trace": "keep-me",
      },
    });
    const payload = res.json<{ method: string; headers: Record<string, string | undefined> }>();
    expect(payload.headers["cookie"]).toBeUndefined();
    expect(payload.headers["authorization"]).toBeUndefined();
    expect(payload.headers["proxy-authorization"]).toBeUndefined();
    expect(payload.headers["x-trace"]).toBe("keep-me");
  });

  it("[B4] 301/302/303 POST 转 GET 时清理 content-length/content-type/transfer-encoding", async () => {
    const res302 = await nodeHttpRequest(`${baseUrl}/redirect-post-302`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": "11",
        Cookie: "same=origin",
      },
      body: '{"ok":true}',
    });
    const payload302 = res302.json<{
      method: string;
      headers: Record<string, string | undefined>;
    }>();
    expect(payload302.method).toBe("GET");
    expect(payload302.headers["content-type"]).toBeUndefined();
    expect(payload302.headers["content-length"]).toBeUndefined();
    expect(payload302.headers["transfer-encoding"]).toBeUndefined();
    expect(payload302.headers["cookie"]).toBe("same=origin");

    const res303 = await nodeHttpRequest(`${baseUrl}/redirect-post-303`, {
      method: "POST",
      headers: {
        "content-type": "text/plain",
        "Transfer-Encoding": "chunked",
      },
      body: "hello",
    });
    const payload303 = res303.json<{
      method: string;
      headers: Record<string, string | undefined>;
    }>();
    expect(payload303.method).toBe("GET");
    expect(payload303.headers["content-type"]).toBeUndefined();
    expect(payload303.headers["content-length"]).toBeUndefined();
    expect(payload303.headers["transfer-encoding"]).toBeUndefined();
  });

  it("[B4] 重定向链路共享总截止时间，累计超时即 reject", async () => {
    await expect(nodeHttpRequest(`${baseUrl}/slow-redirect-1`, { timeoutMs: 180 })).rejects.toThrow(
      /timeout/i,
    );
  });

  it("[B4] 服务端中途断流立即 reject，不悬挂至超时", async () => {
    const start = Date.now();
    await expect(nodeHttpRequest(`${baseUrl}/aborted`, { timeoutMs: 3000 })).rejects.toThrow(
      /aborted|closed|socket hang up/i,
    );
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it("支持 cancelToken 中止在途请求", async () => {
    const token = createCancelToken();
    const pending = nodeHttpRequest(`${baseUrl}/slow`, { cancelToken: token, timeoutMs: 3000 });
    token.abort();
    await expect(pending).rejects.toThrow(/aborted/i);
  });

  it("[B4] parseCookieString 剥离 CR/LF 防止头注入，randomUuidV4 / hasOwn 行为正确", () => {
    const parsed = parseCookieString(
      "uin=12345; qm_keyst=K_1; __proto__=bad\ntoken=abc\rX-Evil: foo=bar\r\nBad Name=1",
    );
    expect(parsed).toEqual({ uin: "12345", qm_keyst: "K_1", token: "abc" });
    expect(Object.prototype.hasOwnProperty.call(parsed, "__proto__")).toBe(false);
    expect(randomUuidV4()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(hasOwn({ a: 1 }, "a")).toBe(true);
    expect(hasOwn({ a: 1 }, "toString")).toBe(false);
  });
});

describe("API/apis/sessions 持久化会话与代际控制", () => {
  const prevConfigDir = process.env["SP_CONFIG_DIR"];
  let tempDir = "";

  beforeEach(() => {
    resetRealHttp();
    tempDir = mkdtempSync(path.join(os.tmpdir(), "splayer-sessions-"));
    process.env["SP_CONFIG_DIR"] = tempDir;
  });

  afterEach(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
    if (prevConfigDir === undefined) delete process.env["SP_CONFIG_DIR"];
    else process.env["SP_CONFIG_DIR"] = prevConfigDir;
  });

  it("按平台独立读写与清空会话，不串数据", () => {
    expect(getSessionCookies("qqmusic")).toEqual({});
    saveSessionCookies("qqmusic", { uin: "10001", qm_keyst: "Q_H_L_abc" });
    saveSessionCookies("kugou", { userid: "20002", token: "kg_tok" });

    expect(getSessionCookies("qqmusic")).toEqual({ uin: "10001", qm_keyst: "Q_H_L_abc" });
    expect(getSessionCookies("kugou")).toEqual({ userid: "20002", token: "kg_tok" });

    clearSessionCookies("qqmusic");
    expect(getSessionCookies("qqmusic")).toEqual({});
    expect(getSessionCookies("kugou")).toEqual({ userid: "20002", token: "kg_tok" });
  });

  it("[M3] replaceQQMusicCookies 彻底清空旧 refresh token、递增代际并剥离换行符", () => {
    const gen0 = getQQMusicSessionGeneration();
    saveSessionCookies("qqmusic", {
      uin: "10001",
      wxuin: "10001",
      wxrefresh_token: "old_wx_refresh",
      qm_keyst: "W_X_old",
    });
    const gen1 = getQQMusicSessionGeneration();
    expect(gen1).toBeGreaterThan(gen0);

    replaceQQMusicCookies({
      uin: "20002\r\nX-Injected: 1",
      qm_keyst: "Q_H_L_new\n",
      qqmusic_key: "Q_H_L_new",
    });
    const gen2 = getQQMusicSessionGeneration();
    expect(gen2).toBeGreaterThan(gen1);

    const saved = getSessionCookies("qqmusic");
    expect(saved.wxrefresh_token).toBeUndefined();
    expect(saved.wxuin).toBeUndefined();
    expect(saved.uin).not.toMatch(/[\r\n]/);
    expect(saved.qm_keyst).toBe("Q_H_L_new");
  });
});

describe("P1-1 /api/apis/call Origin 校验回归", () => {
  // mobile-server.ts 顶层会立即调用 startEmbeddedApiServer() 监听端口，不能在单测中直接 import，
  // 因此通过源码约束验证路由已恢复严格 Origin 校验且不再存在无 Origin 的静态头旁路。
  it("/api/apis/call 仅按 isAllowedLocalOrigin 放行，移除无 Origin 原生头旁路", () => {
    const source = readFileSync(path.resolve(process.cwd(), "API/mobile-server.ts"), "utf8");
    expect(source).not.toContain("isAllowedLocalApiRequest");
    expect(source).not.toContain("SPlayer-Android-Native");
    expect(source).not.toContain("x-requested-with");

    const routeStart = source.indexOf('if (pathname === "/api/apis/call") {');
    const routeEnd = source.indexOf('if (pathname.startsWith("/api/config/"))', routeStart);
    expect(routeStart).toBeGreaterThan(-1);
    expect(routeEnd).toBeGreaterThan(routeStart);
    const routeBlock = source.slice(routeStart, routeEnd);
    expect(routeBlock).toContain(
      "if (!isAllowedLocalOrigin(getHeaderValue(request.headers.origin))) {",
    );
    expect(routeBlock).toContain(
      'sendJson(request, response, 403, { ok: false, error: "forbidden" })',
    );
    expect(routeBlock).toContain(
      'platform === "netease" || platform === "qqmusic" || platform === "kugou"',
    );
  });
});

describe("[B2/M3/S3/S4] QM 会话校验、并发刷票、扫码与缓存回归测试", () => {
  const prevConfigDir = process.env["SP_CONFIG_DIR"];
  let tempDir = "";

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "splayer-qm-"));
    process.env["SP_CONFIG_DIR"] = tempDir;
    clearQQMusicCache();
    clearQQMusicCookies();
    vi.mocked(nodeHttpRequest).mockReset();
  });

  afterEach(() => {
    resetRealHttp();
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
    if (prevConfigDir === undefined) delete process.env["SP_CONFIG_DIR"];
    else process.env["SP_CONFIG_DIR"] = prevConfigDir;
  });

  it("[B2] user_detail 遇到断网/5xx 向上抛错且绝不删除本地 QM 会话", async () => {
    replaceQMCookiesViaRequest({
      uin: "10001",
      qm_keyst: "Q_H_L_valid",
      qqmusic_key: "Q_H_L_valid",
    });
    vi.mocked(nodeHttpRequest).mockRejectedValue(new Error("ECONNREFUSED"));

    await expect(qmUserDetail({})).rejects.toThrow(/ECONNREFUSED/);
    expect(getQQMusicCookies()).toMatchObject({ uin: "10001", qm_keyst: "Q_H_L_valid" });

    vi.mocked(nodeHttpRequest).mockResolvedValue(makeTextResponse("Bad Gateway", 502));
    await expect(qmUserDetail({})).rejects.toThrow(/QM HTTP 502/);
    expect(getQQMusicCookies()).toMatchObject({ uin: "10001", qm_keyst: "Q_H_L_valid" });
  });

  it("[B2] user_detail 仅在服务端明确返回鉴权失效且代际未变时清空会话", async () => {
    replaceQMCookiesViaRequest({
      uin: "10001",
      qm_keyst: "Q_H_L_expired",
      qqmusic_key: "Q_H_L_expired",
    });
    vi.mocked(nodeHttpRequest).mockImplementation(async (_url, opts) => {
      const payload = JSON.parse(String(opts?.body ?? "{}")) as {
        request?: { module?: string; method?: string };
      };
      if (payload.request?.module === "music.getSession.session") {
        return makeJsonResponse({ code: 0, request: { code: 0, data: { session: {} } } });
      }
      if (payload.request?.module === "music.login.LoginServer") {
        return makeJsonResponse({ code: 0, request: { code: -1 } });
      }
      return makeJsonResponse({ code: 0, request: { code: 1000 } });
    });

    const result = await qmUserDetail({});
    expect(result).toMatchObject({ code: 301, loggedIn: false });
    expect(getQQMusicCookies()).toEqual({});
  });

  it("[B2] user_detail 校验期间若已换号，收到旧号鉴权失败时不误删新号会话", async () => {
    replaceQMCookiesViaRequest({ uin: "10001", qm_keyst: "Q_H_L_old", qqmusic_key: "Q_H_L_old" });
    let switched = false;
    vi.mocked(nodeHttpRequest).mockImplementation(async (_url, opts) => {
      const payload = JSON.parse(String(opts?.body ?? "{}")) as {
        request?: { module?: string };
      };
      if (payload.request?.module === "music.getSession.session") {
        return makeJsonResponse({ code: 0, request: { code: 0, data: { session: {} } } });
      }
      if (!switched) {
        switched = true;
        replaceQMCookiesViaRequest({
          uin: "20002",
          qm_keyst: "Q_H_L_new",
          qqmusic_key: "Q_H_L_new",
        });
      }
      return makeJsonResponse({ code: 0, request: { code: 1000 } });
    });

    const result = await qmUserDetail({});
    expect(result).toMatchObject({ code: 301, loggedIn: false });
    expect(getQQMusicCookies()).toMatchObject({ uin: "20002", qm_keyst: "Q_H_L_new" });
  });

  it("[B2] user_detail 触发刷票时若刷票接口遇网络异常，向上抛出且不清空会话", async () => {
    replaceQMCookiesViaRequest({ uin: "10001", qm_keyst: "Q_H_L_exp", qqmusic_key: "Q_H_L_exp" });
    vi.mocked(nodeHttpRequest).mockImplementation(async (_url, opts) => {
      const payload = JSON.parse(String(opts?.body ?? "{}")) as {
        request?: { module?: string };
      };
      if (payload.request?.module === "music.getSession.session") {
        return makeJsonResponse({ code: 0, request: { code: 0, data: { session: {} } } });
      }
      if (payload.request?.module === "music.login.LoginServer") {
        throw new Error("ETIMEDOUT");
      }
      return makeJsonResponse({ code: 0, request: { code: 1000 } });
    });

    await expect(qmUserDetail({})).rejects.toThrow(/ETIMEDOUT/);
    expect(getQQMusicCookies()).toMatchObject({ uin: "10001", qm_keyst: "Q_H_L_exp" });
  });

  it("[M3] refreshQMCredential 刷票期间若已登出或换号，放弃回写防复活旧号", async () => {
    replaceQMCookiesViaRequest({ uin: "10001", qm_keyst: "Q_H_L_old", qqmusic_key: "Q_H_L_old" });
    vi.mocked(nodeHttpRequest).mockImplementation(async () => {
      // 模拟刷票在途期间用户已退出登录
      clearQQMusicCookies();
      return makeJsonResponse({
        code: 0,
        request: {
          code: 0,
          data: { musickey: "Q_H_L_resurrected", str_musicid: "10001" },
        },
      });
    });

    const refreshed = await refreshQMCredential();
    expect(refreshed).toBe(false);
    expect(getQQMusicCookies()).toEqual({});
  });

  it("[M3/S4] login_qr_check 校验 jumpUrl 必须为 https 的 .qq.com 域名，微信换票不带旧会话且替换存储", async () => {
    // 非法非 .qq.com 域名与 http 协议均应被拒绝
    vi.mocked(nodeHttpRequest).mockResolvedValueOnce(
      makeTextResponse(
        "ptuiCB('0','0','https://evil-qq.com/check_sig?sig=SECRET','0','ok','Nick')",
      ),
    );
    await expect(login_qr_check({ type: "qq", key: "qrsig1" })).rejects.toThrow(
      /无效的 QQ 登录跳转链接/,
    );

    vi.mocked(nodeHttpRequest).mockResolvedValueOnce(
      makeTextResponse(
        "ptuiCB('0','0','http://ssl.ptlogin2.qq.com/check_sig?sig=SECRET','0','ok','Nick')",
      ),
    );
    await expect(login_qr_check({ type: "qq", key: "qrsig2" })).rejects.toThrow(
      /无效的 QQ 登录跳转链接/,
    );

    // 微信换票不发送旧 Cookie，且替换清空旧账号的 psrf_qqrefresh_token
    replaceQMCookiesViaRequest({
      uin: "10001",
      qm_keyst: "Q_H_L_old",
      psrf_qqrefresh_token: "stale_qq_refresh",
    });
    let loginReqCookie = "";
    vi.mocked(nodeHttpRequest).mockImplementation(async (url, opts) => {
      if (url.includes("lp.open.weixin.qq.com")) {
        return makeTextResponse("window.wx_errcode=405;window.wx_code='WX_CODE_123';");
      }
      loginReqCookie = opts?.headers?.Cookie ?? "";
      return makeJsonResponse({
        code: 0,
        request: {
          code: 0,
          data: { str_musicid: "30003", musickey: "W_X_new", nick: "WXUser" },
        },
      });
    });

    const wxResult = await login_qr_check({ type: "wx", key: "uuid1" });
    expect(wxResult).toMatchObject({ code: 200, status: 4, nickname: "WXUser" });
    expect(loginReqCookie).not.toContain("Q_H_L_old");
    expect(getQQMusicCookies().psrf_qqrefresh_token).toBeUndefined();
    expect(getQQMusicCookies().uin).toBe("30003");
  });

  const mockQQQrSteps = (hooks?: { onCheckSig?: () => void; onAuthorize?: () => void }) => {
    vi.mocked(nodeHttpRequest).mockImplementation(async (url, opts) => {
      if (url.includes("ptqrlogin")) {
        return makeTextResponse(
          "ptuiCB('0','0','https://ssl.ptlogin2.qq.com/check_sig?uin=12345&sig=abc','0','ok','Nick')",
        );
      }
      if (url.includes("check_sig")) {
        hooks?.onCheckSig?.();
        return makeTextResponse("ok", 200, {}, ["p_skey=pskey_value_123; Path=/;"]);
      }
      if (url.includes("graph.qq.com/oauth2.0/authorize")) {
        hooks?.onAuthorize?.();
        return makeTextResponse("", 302, {
          location: "https://y.qq.com/portal/wx_redirect.html?code=QQ_AUTH_CODE&state=state",
        });
      }
      const payload = JSON.parse(String(opts?.body ?? "{}")) as {
        request?: { module?: string; method?: string };
      };
      if (
        payload.request?.module === "QQConnectLogin.LoginServer" &&
        payload.request?.method === "QQLogin"
      ) {
        return makeJsonResponse({
          code: 0,
          request: {
            code: 0,
            data: { str_musicid: "88888", musickey: "Q_H_L_qr_scanned", nick: "ScannedUser" },
          },
        });
      }
      throw new Error(`unexpected request url: ${url}`);
    });
  };

  it("[P1-4] QQ 扫码正常确认且会话代际未变时写入新凭据并返回 status 4", async () => {
    mockQQQrSteps();
    const result = await login_qr_check({ type: "qq", key: "qrsig_ok" });
    expect(result).toMatchObject({ code: 200, status: 4, nickname: "ScannedUser" });
    expect(getQQMusicCookies()).toMatchObject({
      uin: "88888",
      qm_keyst: "Q_H_L_qr_scanned",
      qqmusic_key: "Q_H_L_qr_scanned",
    });
  });

  it("[P1-4] QQ 扫码多步请求中途登出时拒绝回写旧凭据且保持登出状态", async () => {
    replaceQMCookiesViaRequest({ uin: "10001", qm_keyst: "Q_H_L_old", qqmusic_key: "Q_H_L_old" });
    mockQQQrSteps({
      onCheckSig: () => {
        clearQQMusicCookies();
      },
    });

    await expect(login_qr_check({ type: "qq", key: "qrsig_logout" })).rejects.toThrow(
      /session changed during QR login/,
    );
    expect(getQQMusicCookies()).toEqual({});
  });

  it("[P1-4] QQ 扫码多步请求中途外部换号时拒绝覆盖新账号 Cookie", async () => {
    replaceQMCookiesViaRequest({ uin: "10001", qm_keyst: "Q_H_L_old", qqmusic_key: "Q_H_L_old" });
    mockQQQrSteps({
      onAuthorize: () => {
        replaceQMCookiesViaRequest({
          uin: "20002",
          qm_keyst: "Q_H_L_external",
          qqmusic_key: "Q_H_L_external",
        });
      },
    });

    await expect(login_qr_check({ type: "qq", key: "qrsig_switch" })).rejects.toThrow(
      /session changed during QR login/,
    );
    expect(getQQMusicCookies()).toMatchObject({
      uin: "20002",
      qm_keyst: "Q_H_L_external",
    });
  });

  it("[P1-4] 微信扫码换票期间外部写入新 Cookie 时拒绝覆盖", async () => {
    vi.mocked(nodeHttpRequest).mockImplementation(async (url) => {
      if (url.includes("lp.open.weixin.qq.com")) {
        return makeTextResponse("window.wx_errcode=405;window.wx_code='WX_CODE_RACE';");
      }
      replaceQMCookiesViaRequest({
        uin: "20002",
        qm_keyst: "Q_H_L_wx_external",
        qqmusic_key: "Q_H_L_wx_external",
      });
      return makeJsonResponse({
        code: 0,
        request: {
          code: 0,
          data: { str_musicid: "30003", musickey: "W_X_scanned", nick: "WXUser" },
        },
      });
    });

    await expect(login_qr_check({ type: "wx", key: "uuid_race" })).rejects.toThrow(
      /session changed during QR login/,
    );
    expect(getQQMusicCookies()).toMatchObject({
      uin: "20002",
      qm_keyst: "Q_H_L_wx_external",
    });
  });

  it("[M3] callQQMusic 不缓存非 200 响应与空搜索结果", async () => {
    let calls = 0;
    vi.mocked(nodeHttpRequest).mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        return makeJsonResponse({
          code: 0,
          request: { code: 0, data: { body: { item_song: [] }, meta: { sum: 0 } } },
        });
      }
      return makeJsonResponse({
        code: 0,
        request: {
          code: 0,
          data: {
            body: { item_song: [{ id: 1, mid: "001mid", title: "Hit", interval: 180 }] },
            meta: { sum: 1 },
          },
        },
      });
    });

    const first = await callQQMusic<{ songs: unknown[] }>("search", {
      keywords: "empty-then-hit",
      type: 0,
    });
    expect(first.songs).toHaveLength(0);
    const second = await callQQMusic<{ songs: unknown[] }>("search", {
      keywords: "empty-then-hit",
      type: 0,
    });
    expect(second.songs).toHaveLength(1);
    expect(calls).toBe(2);

    // 再次调用应命中缓存
    const third = await callQQMusic<{ songs: unknown[] }>("search", {
      keywords: "empty-then-hit",
      type: 0,
    });
    expect(third.songs).toHaveLength(1);
    expect(calls).toBe(2);

    // 非 200 响应（如 400）不应缓存
    const bad = await callQQMusic<{ code: number }>("search", { keywords: "", type: 0 });
    expect(bad.code).toBe(400);
  });
});

describe("P1-2 KG 搜索分页条数与 total 口径一致（不混入 group/Grp 子版本）", () => {
  beforeEach(() => {
    vi.mocked(nodeHttpRequest).mockReset();
  });

  afterEach(() => {
    resetRealHttp();
  });

  it("mobilecdn 返回带 group 的主结果时只返回主结果且 pagesize=limit、total 保持上游值", async () => {
    let requestedUrl = "";
    vi.mocked(nodeHttpRequest).mockImplementation(async (url) => {
      requestedUrl = url;
      return makeJsonResponse({
        status: 1,
        error_code: 0,
        data: {
          total: 50,
          info: [
            {
              audio_id: 101,
              hash: "main_hash_1",
              songname: "Main 1",
              group: [{ audio_id: 9001, hash: "sub_hash_1", songname: "Sub 1" }],
            },
            {
              audio_id: 102,
              hash: "main_hash_2",
              songname: "Main 2",
              group: [{ audio_id: 9002, hash: "sub_hash_2", songname: "Sub 2" }],
            },
            { audio_id: 103, hash: "main_hash_3", songname: "Main 3" },
          ],
        },
      });
    });

    const result = (await kgSearch({ keywords: "分页测试", page: 1, limit: 30, type: 0 })) as {
      total: number;
      songs: Array<{ audioId: number; hash: string }>;
    };

    expect(requestedUrl).toContain("mobilecdn.kugou.com");
    expect(requestedUrl).toContain("pagesize=30");
    expect(result.total).toBe(50);
    expect(result.songs).toHaveLength(3);
    expect(result.songs.map((s) => s.audioId)).toEqual([101, 102, 103]);
    expect(result.songs.map((s) => s.hash)).toEqual(["main_hash_1", "main_hash_2", "main_hash_3"]);
  });

  it("降级 legacy 搜索时同样只返回主结果不混入 Grp 子版本", async () => {
    let legacyUrl = "";
    vi.mocked(nodeHttpRequest).mockImplementation(async (url) => {
      if (url.includes("mobilecdn.kugou.com")) {
        throw new Error("mobilecdn unavailable");
      }
      legacyUrl = url;
      return makeJsonResponse({
        status: 1,
        error_code: 0,
        data: {
          total: 50,
          lists: [
            {
              Audioid: 201,
              FileHash: "legacy_hash_1",
              SongName: "Legacy 1",
              Duration: 180,
              Grp: [{ Audioid: 9001, FileHash: "legacy_sub_1", SongName: "Grp 1", Duration: 170 }],
            },
            {
              Audioid: 202,
              FileHash: "legacy_hash_2",
              SongName: "Legacy 2",
              Duration: 180,
              Grp: [{ Audioid: 9002, FileHash: "legacy_sub_2", SongName: "Grp 2", Duration: 170 }],
            },
            { Audioid: 203, FileHash: "legacy_hash_3", SongName: "Legacy 3", Duration: 180 },
          ],
        },
      });
    });

    const result = (await kgSearch({ keywords: "分页测试", page: 1, limit: 30, type: "song" })) as {
      total: number;
      songs: Array<{ audioId: number; hash: string }>;
    };

    expect(legacyUrl).toContain("songsearch.kugou.com");
    expect(legacyUrl).toContain("pagesize=30");
    expect(result.total).toBe(50);
    expect(result.songs).toHaveLength(3);
    expect(result.songs.map((s) => s.audioId)).toEqual([201, 202, 203]);
    expect(result.songs.map((s) => s.hash)).toEqual([
      "legacy_hash_1",
      "legacy_hash_2",
      "legacy_hash_3",
    ]);
  });
});

describe("[M1/M2/M7/M8/S1] KG 音质去重、降档语义、分页上限、刷票与空保护", () => {
  const prevConfigDir = process.env["SP_CONFIG_DIR"];
  let tempDir = "";

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "splayer-kg-"));
    process.env["SP_CONFIG_DIR"] = tempDir;
    vi.mocked(nodeHttpRequest).mockReset();
  });

  afterEach(() => {
    resetRealHttp();
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
    if (prevConfigDir === undefined) delete process.env["SP_CONFIG_DIR"];
    else process.env["SP_CONFIG_DIR"] = prevConfigDir;
  });

  it("[M1/M7] song_url 统一小写去重、只请求存在档位、extId 防 NaN、正确区分 sq 与降档/试听", async () => {
    saveSessionCookies("kugou", {
      userid: "12345",
      token: "kg_tok",
      dfid: "dfid_1",
      tokenRefreshAt: String(Date.now()),
    });

    const urlCalls: Array<{
      quality: string | null;
      hash: string | null;
      audioId: string | null;
      albumId: string | null;
    }> = [];
    vi.mocked(nodeHttpRequest).mockImplementation(async (url) => {
      if (url.includes("/v2/get_res_privilege/lite")) {
        return makeJsonResponse({
          status: 1,
          error_code: 0,
          data: [
            {
              hash: "HASH320UPPER",
              level: 4,
              quality: "320",
              relate_goods: [{ hash: "HASH128UPPER", level: 2, quality: "128" }],
            },
          ],
        });
      }
      if (url.includes("/v5/url")) {
        const parsed = new URL(url);
        urlCalls.push({
          quality: parsed.searchParams.get("quality"),
          hash: parsed.searchParams.get("hash"),
          audioId: parsed.searchParams.get("album_audio_id"),
          albumId: parsed.searchParams.get("album_id"),
        });
        return makeJsonResponse({
          status: 1,
          error_code: 0,
          data: { url: "https://cdn.kugou.test/audio.mp3", timelength: 180000 },
        });
      }
      return makeJsonResponse({ status: 1, error_code: 0 });
    });

    // 1. 请求 hi-res 但仅有 320/128：不请求不存在的 high/flac，且标为 isFallback: true
    const hiResRes = (await kgSongUrl({
      hash: "hash320upper",
      audioId: "not-a-number",
      albumId: "-99",
      level: "hi-res",
      durationMs: 180000,
    })) as { code: number; data?: { level?: string; isFallback?: boolean; isTrial?: boolean } };
    expect(hiResRes.code).toBe(200);
    expect(hiResRes.data).toMatchObject({ level: "hq", isFallback: true, isTrial: false });
    expect(urlCalls).toHaveLength(1);
    expect(urlCalls[0]).toEqual({
      quality: "320",
      hash: "hash320upper",
      audioId: "0",
      albumId: "0",
    });

    // 2. 请求 sq 映射到 128 并命中完整音频：不是降档（isFallback: false, level: "sq"）
    urlCalls.length = 0;
    const sqRes = (await kgSongUrl({
      hash: "HASH128UPPER",
      audioId: "67890",
      albumId: "54321",
      level: "sq",
      durationMs: 180000,
    })) as { code: number; data?: { level?: string; isFallback?: boolean; isTrial?: boolean } };
    expect(sqRes.code).toBe(200);
    expect(sqRes.data).toMatchObject({ level: "sq", isFallback: false, isTrial: false });
    expect(urlCalls).toHaveLength(1);
    expect(urlCalls[0]).toEqual({
      quality: "128",
      hash: "hash128upper",
      audioId: "67890",
      albumId: "54321",
    });

    // 3. 仅拿到试听流时，即使档位匹配也必须标记 isTrial: true 且 isFallback: true
    vi.mocked(nodeHttpRequest).mockImplementation(async (url) => {
      if (url.includes("/v2/get_res_privilege/lite")) {
        return makeJsonResponse({
          status: 1,
          error_code: 0,
          data: [{ hash: "HASH128UPPER", level: 2, quality: "128" }],
        });
      }
      return makeJsonResponse({
        status: 1,
        error_code: 0,
        data: { url: "https://cdn.kugou.test/trial.mp3", isFreePart: 1, timelength: 30000 },
      });
    });
    const trialRes = (await kgSongUrl({
      hash: "hash128upper",
      level: "sq",
      durationMs: 180000,
    })) as { code: number; data?: { isFallback?: boolean; isTrial?: boolean } };
    expect(trialRes.data).toMatchObject({ isTrial: true, isFallback: true });
  });

  it("[回归] KG 上游 status=1/priv_status=1 的完整流不因搜索时长元数据偏大被误判为试听", async () => {
    saveSessionCookies("kugou", {
      userid: "12345",
      token: "kg_tok",
      dfid: "dfid_1",
      tokenRefreshAt: String(Date.now()),
    });
    vi.mocked(nodeHttpRequest).mockImplementation(async (url) => {
      const parsed = new URL(url);
      const quality = parsed.searchParams.get("quality");
      // 模拟真机：flac/320 仅回 60s 试听片段，128 档回 status=1/priv_status=1 完整流但 timeLength=235s（搜索元数据 309s）
      if (quality === "flac" || quality === "320") {
        return makeJsonResponse({
          status: 1,
          error_code: 0,
          data: {
            status: 2,
            priv_status: 0,
            hash_offset: { start_ms: 0, end_ms: 60000 },
            url: "https://cdn.kugou.test/preview60s.mp3",
          },
        });
      }
      return makeJsonResponse({
        status: 1,
        error_code: 0,
        data: {
          status: 1,
          priv_status: 1,
          timeLength: 235,
          url: "https://cdn.kugou.test/full235s.mp3",
        },
      });
    });
    const res = (await kgSongUrl({
      hash: "10e80d97ae5dbf6f13108c3c7fdfda9b",
      level: "lossless",
      durationMs: 309000,
    })) as { code: number; data?: { url?: string; isTrial?: boolean } };
    expect(res.code).toBe(200);
    expect(res.data).toMatchObject({ url: "https://cdn.kugou.test/full235s.mp3", isTrial: false });
  });

  it("[M2] fetchAllPages 具备 maxPages 上限防止无限分页", async () => {
    let called = 0;
    const result = await fetchAllPages(
      async (page) => {
        called += 1;
        return { items: [page * 10 + 1, page * 10 + 2] };
      },
      2,
      { maxPages: 4 },
    );
    expect(called).toBe(4);
    expect(result.items).toHaveLength(8);
  });

  it("KG 资料过期后续期遇网络异常不可误报为未登录", async () => {
    saveSessionCookies("kugou", {
      userid: "12345",
      token: "test-token",
      edition: "standard",
      loginAt: "1",
    });
    vi.mocked(nodeHttpRequest)
      .mockResolvedValueOnce(makeJsonResponse({ errcode: 20017, status: 0 }))
      .mockRejectedValue(new Error("network down"));
    await expect(kgUserDetail({})).rejects.toThrow();
    expect(
      vi.mocked(nodeHttpRequest).mock.calls.some(([url]) => String(url).includes("login_by_token")),
    ).toBe(true);
    expect(getSessionCookies("kugou").userid).toBe("12345");
  });

  it("KG 空资料视为异常，不据此退出", async () => {
    saveSessionCookies("kugou", {
      userid: "12345",
      token: "test-token",
      edition: "standard",
      loginAt: "1",
    });
    vi.mocked(nodeHttpRequest).mockResolvedValueOnce(makeJsonResponse({ status: 1, data: {} }));
    await expect(kgUserDetail({})).rejects.toThrow("Incomplete KG profile");
  });
  it.each([true, false])("KG 共享失败请求按调用目的处理，预续期先发=%s", async (first) => {
    saveSessionCookies("kugou", {
      userid: "12345",
      token: "test-token",
      edition: "standard",
      loginAt: "1",
    });
    const req = vi.mocked(nodeHttpRequest);
    req.mockClear();
    req.mockRejectedValue(new Error("network down"));
    const session = getSessionCookies("kugou");
    const results = await Promise.allSettled([
      refreshKugouSession(session, false, first),
      refreshKugouSession(session, false, !first),
    ]);
    expect(results[first ? 0 : 1]).toEqual({ status: "fulfilled", value: false });
    expect(results[first ? 1 : 0].status).toBe("rejected");
    expect(req).toHaveBeenCalledTimes(1);
  });

  it("[M8] refreshKugouSession 刷新失败时不持久化 tokenRefreshAt", async () => {
    const oldRefreshAt = String(Date.now() - 48 * 60 * 60 * 1000);
    saveSessionCookies("kugou", {
      userid: "12345",
      token: "kg_tok",
      edition: "standard",
      loginAt: oldRefreshAt,
      tokenRefreshAt: oldRefreshAt,
    });
    vi.mocked(nodeHttpRequest).mockRejectedValue(new Error("network down"));

    const ok = await refreshKugouSession(getSessionCookies("kugou"), false, true);
    expect(ok).toBe(false);
    expect(getSessionCookies("kugou").tokenRefreshAt).toBe(oldRefreshAt);
  });

  it("[S1] KG album/artist/playlist 对空数组或空对象响应安全保护", async () => {
    vi.mocked(nodeHttpRequest).mockImplementation(async (url) => {
      if (url.includes("/kmr/v2/albums")) {
        return makeJsonResponse({
          status: 1,
          error_code: 0,
          data: [{ album_id: "1", album_name: "EmptyAlbum" }],
        });
      }
      if (url.includes("/v1/album_audio/lite")) {
        return makeJsonResponse({ status: 1, error_code: 0, data: null });
      }
      if (url.includes("/kmr/v3/author")) {
        return makeJsonResponse({ status: 1, error_code: 0, data: null });
      }
      if (url.includes("/kmr/v1/audio_group/author") || url.includes("/kmr/v1/author/albums")) {
        return makeJsonResponse({ status: 1, error_code: 0, data: null });
      }
      if (url.includes("/pubsongs/v2/get_other_list_file_nofilt")) {
        return makeJsonResponse({ status: 1, error_code: 0, data: null });
      }
      return makeJsonResponse({ status: 1, error_code: 0, data: {} });
    });

    const albumRes = (await kgAlbum({ id: "1" })) as { code: number; songs: unknown[] };
    expect(albumRes.code).toBe(200);
    expect(albumRes.songs).toEqual([]);

    const artistRes = (await kgArtist({ id: "2" })) as {
      code: number;
      songs: unknown[];
      albums: unknown[];
    };
    expect(artistRes.code).toBe(200);
    expect(artistRes.songs).toEqual([]);
    expect(artistRes.albums).toEqual([]);

    const playlistRes = (await kgPlaylist({ id: "collection_1" })) as {
      code: number;
      songs: unknown[];
    };
    expect(playlistRes.code).toBe(200);
    expect(playlistRes.songs).toEqual([]);
  });
});

describe("KG / QM 核心算法与归一化", () => {
  it("explicit 标签识别与剥离（兼容 Node 12 索引）", () => {
    expect(isExplicitLabel("Song (Explicit)")).toBe(true);
    expect(stripExplicitLabel("Song (Explicit)")).toBe("Song");
    expect(stripExplicitLabel("Song (Live | Explicit)")).toBe("Song (Live)");
    expect(isExplicitLabel("Normal Song")).toBe(false);
  });

  it("KG 签名、响应清理、>300 分页拉取与歌曲归一化", async () => {
    expect(cleanKgResponse('<!--KG_TAG_RES_START-->{"ok":1}<!--KG_TAG_RES_END-->')).toBe(
      '{"ok":1}',
    );
    expect(signatureAndroidParams({ b: 2, a: 1 }, "{}")).toHaveLength(32);
    expect(signKey("abcdef", "123456", 0, 1005)).toHaveLength(32);

    const pagesCalled: number[] = [];
    const paged = await fetchAllPages(async (page) => {
      pagesCalled.push(page);
      const start = (page - 1) * 2;
      const all = [1, 2, 3, 4, 5];
      return { items: all.slice(start, start + 2), total: all.length };
    }, 2);
    expect(paged).toEqual({ items: [1, 2, 3, 4, 5], total: 5 });
    expect(pagesCalled).toEqual([1, 2, 3]);

    const song = normalizeKGSong({
      base: { audio_id: 99, audio_name: "Track (Explicit)", album_id: 77 },
      audio_info: { hash_128: "h128", filesize_128: 1000, timelength_128: 180000 },
      authors: [{ author_id: 1, author_name: "Artist &amp; Co" }],
      album_info: { album_name: "Album", cover: "http://img/{size}/a.jpg" },
    });
    expect(song.name).toBe("Track");
    expect(song.explicit).toBe(true);
    expect(song.artist).toBe("Artist & Co");
    expect(song.cover).toBe("https://img/300/a.jpg");
    expect(song.duration).toBe(180000);
  });

  it("QM 凭据、会员归一与歌曲归一", () => {
    const sess = credentialToSession({ musicid: "o12345", musickey: "Q_H_L_1", openid: "op1" }, 2);
    expect(sess.uin).toBe("12345");
    expect(sess.qm_keyst).toBe("Q_H_L_1");
    expect(sessionToCookieHeader(sess)).toContain("uin=12345");

    expect(normalizeQQMusicVip({ svip: 1, identity: { level: 5 } })).toEqual({
      isVip: true,
      vipLevel: 5,
    });
    expect(normalizeQQMusicVip(null)).toEqual({ isVip: false, vipLevel: 0 });

    const qmSong = normalizeQMSong({
      id: 101,
      mid: "001mid",
      title: "Hello (Explicit)",
      interval: 210,
      singer: [{ mid: "s1", name: "Singer" }],
      album: { mid: "a1", name: "Alb", time_public: "2024-05-01" },
      file: { media_mid: "m1", size_flac: 20000000 },
    });
    expect(qmSong.name).toBe("Hello");
    expect(qmSong.explicit).toBe(true);
    expect(qmSong.duration).toBe(210000);
    expect(qmSong.mediaMid).toBe("m1");
    expect(qmSong.year).toBe(2024);
  });

  it("QM 与 KG 评论分页归一化（含 KG addtime +08:00 时区解析）", () => {
    const qmPage = normalizeQQMusicCommentPage(
      {
        comments: [
          {
            CmId: "c1",
            Nick: "Alice",
            Content: "Nice",
            Avatar: "http://a.test/1.jpg",
            PubTime: 1700000000,
            PraiseNum: 9,
          },
        ],
        total: 10,
        hasMore: true,
        nextCursor: "seq_1",
      },
      1,
      20,
    );
    expect(qmPage.list[0]).toMatchObject({
      id: "c1",
      userName: "Alice",
      avatar: "https://a.test/1.jpg",
      time: 1700000000000,
      likedCount: 9,
    });
    expect(qmPage.nextCursor).toBe("seq_1");

    const kgPage = normalizeKugouCommentPage(
      {
        data: {
          count: 2,
          current_page: 1,
          list: [
            {
              id: 88,
              user_name: "Bob",
              content: "Good",
              addtime: "2024-05-01 12:00:00",
              user_pic: "http://b.test/u.jpg",
              like: { count: 3 },
            },
            {
              id: 89,
              user_name: "Carol",
              content: "UTC explicit",
              addtime: "2024-05-01T12:00:00Z",
            },
          ],
        },
      },
      1,
      20,
    );
    expect(kgPage.list[0]).toMatchObject({
      id: "88",
      userName: "Bob",
      avatar: "https://b.test/u.jpg",
      likedCount: 3,
      time: Date.UTC(2024, 4, 1, 4, 0, 0),
    });
    expect(kgPage.list[1]?.time).toBe(Date.UTC(2024, 4, 1, 12, 0, 0));
  });

  it("[M7] QM 歌词 lookupId 区分数字 songID 与合法 songmid，缺 extId 时回退按查询匹配", async () => {
    const withExtId = {
      source: "qqmusic",
      id: "0039MnYb0qxYhV",
      extId: "97773",
      title: "晴天",
      artists: [{ name: "周杰伦" }],
      duration: 269000,
    } as Track;
    const midOnly = {
      source: "qqmusic",
      id: "0039MnYb0qxYhV",
      title: "晴天",
      artists: [{ name: "周杰伦" }],
      duration: 269000,
    } as Track;
    const allDigitMidOnly = {
      source: "qqmusic",
      id: "00123456789012",
      title: "晴天",
      artists: [{ name: "周杰伦" }],
      duration: 269000,
    } as Track;
    const fourteenDigitMid = {
      source: "qqmusic",
      id: "12345678901234",
      title: "晴天",
      artists: [{ name: "周杰伦" }],
      duration: 269000,
    } as Track;
    const numericIdOnly = {
      source: "qqmusic",
      id: "97773",
      title: "晴天",
      artists: [{ name: "周杰伦" }],
      duration: 269000,
    } as Track;

    expect(resolveQQMusicLyricLookupId(withExtId)).toBe("97773");
    expect(resolveQQMusicLyricLookupId(midOnly)).toBeNull();
    expect(resolveQQMusicLyricLookupId(allDigitMidOnly)).toBeNull();
    expect(resolveQQMusicLyricLookupId(fourteenDigitMid)).toBeNull();
    expect(resolveQQMusicLyricLookupId(numericIdOnly)).toBe("97773");
  });

  it("callKugou / callQQMusic 拒绝原型链属性与未知模块名", async () => {
    await expect(callKugou("toString")).rejects.toThrow(/unknown kg api/);
    await expect(callQQMusic("constructor")).rejects.toThrow(/unknown qm api/);
  });
});
