import { createCipheriv, createHash, randomBytes } from "crypto";
import https from "https";

/**
 * NCM 社交通道的固定 PC eapi 端点。
 * 与音乐 API 的 weapi 通道分开，只用于一起听房间。
 */
export const nativeEndpoints = {
  account: "/api/w/nuser/account/get",
  userDetail: "/api/w/v1/user/detail/",
  userFollows: "/api/user/getfollows/",
  userFollowers: "/api/user/getfolloweds/",
  conversations: "/api/msg/private/users",
  history: "/api/msg/private/history",
  send: "/api/msg/private/send",
  recommendations: "/api/v3/discovery/recommend/songs",
  roomStatus: "/api/listen/together/status/get",
  roomCheck: "/api/listen/together/room/check",
  roomPlaylist: "/api/listen/together/sync/playlist/get",
  roomCreate: "/api/listen/together/room/create",
  roomAccept: "/api/listen/together/play/invitation/accept",
  roomLeave: "/api/listen/together/end/v2",
  roomHeartbeat: "/api/listen/together/heartbeat",
  roomCommand: "/api/listen/together/play/command/report",
  roomAdd: "/api/listen/together/sync/list/command/report",
  roomHeart: "/api/listen/together/heart/rcmd/change",
  roomInvite: "/api/listen/together/invite/message/send",
  shortLink: "/api/middle/shorturl/generate",
  roomSongs: "/api/v3/song/detail",
} as const;

export type NativeOperation = keyof typeof nativeEndpoints;

/** 内嵌运行时是 Node 12，没有全局 AbortController / AbortSignal，用最小实现替代。 */
export class CancelToken {
  private listeners: Array<() => void> = [];
  public aborted = false;
  public reason: Error = new Error("cancelled");

  abort(reason?: Error): void {
    if (this.aborted) return;
    this.aborted = true;
    if (reason) this.reason = reason;
    const listeners = this.listeners;
    this.listeners = [];
    for (const listener of listeners) listener();
  }

  onAbort(listener: () => void): () => void {
    if (this.aborted) {
      listener();
      return () => {};
    }
    this.listeners.push(listener);
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index >= 0) this.listeners.splice(index, 1);
    };
  }

  throwIfAborted(): void {
    if (this.aborted) throw this.reason;
  }
}

export class NativeSocialError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

/** 写操作：结果未知时绝不自动重放。 */
const MUTATIONS: NativeOperation[] = [
  "send",
  "roomCreate",
  "roomAccept",
  "roomLeave",
  "roomHeartbeat",
  "roomCommand",
  "roomHeart",
  "roomAdd",
  "roomInvite",
  "shortLink",
];

const HOST = "interfacepc.music.163.com";
const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const RETRY_DELAYS_MS = [250, 500];

/**
 * eapi 的签名路径与 HTTP 路径不同，必须在变换路径前签名。
 * 加密算法与报文格式由服务端协议固定（AES-128-ECB + MD5 摘要），不可替换为其他模式。
 * @param path - /api 开头的签名路径
 * @param data - 业务参数和 PC header
 * @returns URL 编码的密文表单
 */
export const encodeNativeEapi = (path: string, data: Record<string, unknown>): string => {
  const text = JSON.stringify(data);
  const digest = createHash("md5").update(`nobody${path}use${text}md5forencrypt`).digest("hex");
  const cipher = createCipheriv("aes-128-ecb", Buffer.from("e82ckenh8dichen8"), null);
  const encrypted = Buffer.concat([
    cipher.update(`${path}-36cd479b6b5-${text}-36cd479b6b5-${digest}`, "utf8"),
    cipher.final(),
  ]);
  return `params=${encrypted.toString("hex").toUpperCase()}`;
};

const delay = (ms: number, token: CancelToken): Promise<void> =>
  new Promise((resolve, reject) => {
    if (token.aborted) {
      reject(token.reason);
      return;
    }
    const timer = setTimeout(() => {
      off();
      resolve();
    }, ms);
    const off = token.onAbort(() => {
      clearTimeout(timer);
      reject(token.reason);
    });
  });

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/** 固定域名的单次 POST；不跟随重定向，响应体有上限。 */
const postOnce = (
  path: string,
  body: string,
  headers: Record<string, string>,
  token: CancelToken,
): Promise<RawResponse> =>
  new Promise((resolve, reject) => {
    if (token.aborted) {
      reject(token.reason);
      return;
    }
    const request = https.request(
      {
        host: HOST,
        path: `/eapi/${path.slice(5)}`,
        method: "POST",
        headers: { ...headers, "Content-Length": String(Buffer.byteLength(body)) },
        agent: false,
        servername: HOST,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let length = 0;
        response.on("data", (chunk: Buffer) => {
          length += chunk.length;
          if (length > MAX_RESPONSE_BYTES) {
            request.destroy(new NativeSocialError("response-too-large"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          off();
          resolve({
            status: response.statusCode || 0,
            headers: response.headers,
            body: Buffer.concat(chunks),
          });
        });
        response.on("error", (error) => {
          off();
          reject(error);
        });
      },
    );
    const off = token.onAbort(() => {
      request.destroy();
      reject(token.reason);
    });
    // 超时按网络错误处理：只读请求可重试，写请求记为结果未知
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error("request-timeout"));
    });
    request.on("error", (error) => {
      off();
      reject(error);
    });
    request.end(body);
  });

export interface NativeTransportOptions {
  /** 取当前账号 cookie；缺失 MUSIC_U 视为未登录 */
  cookies: () => Record<string, string>;
  /** 吸收服务端下发的辅助会话标识（仅 NMTID） */
  mergeCookies: (cookies: Record<string, string>) => void;
}

export interface NativeTransport {
  call: (
    operation: NativeOperation,
    data: Record<string, unknown>,
    token: CancelToken,
  ) => Promise<Record<string, unknown>>;
}

/** 创建固定域名的 PC eapi 传输，只读请求可重试，写操作永不自动重放。 */
export const createNativeTransport = (options: NativeTransportOptions): NativeTransport => {
  let cooldownUntil = 0;
  let cooldownAccount = "";
  const call = async (
    operation: NativeOperation,
    data: Record<string, unknown>,
    token: CancelToken,
  ): Promise<Record<string, unknown>> => {
    const cookies = options.cookies();
    if (!cookies.MUSIC_U) throw new NativeSocialError("auth-required");
    if (cooldownAccount !== cookies.MUSIC_U) {
      cooldownAccount = cookies.MUSIC_U;
      cooldownUntil = 0;
    }
    if (Date.now() < cooldownUntil) throw new NativeSocialError("rate-limited");
    let path: string = nativeEndpoints[operation];
    if (["userDetail", "userFollows", "userFollowers"].indexOf(operation) >= 0) {
      if (!/^[1-9]\d{0,19}$/.test(String(data.userId)))
        throw new NativeSocialError("invalid-input");
      path += String(data.userId);
    }
    const business = { ...data };
    if (operation === "userFollows") delete business.userId;
    const header: Record<string, string> = {
      os: "pc",
      appver: "3.1.29.205117",
      osver: "Microsoft-Windows-10-Professional-build-19045-64bit",
      channel: "netease",
      deviceId: cookies.deviceId || "",
      __csrf: cookies.__csrf || "",
      MUSIC_U: cookies.MUSIC_U,
      requestId: `${Date.now()}_${randomBytes(2).toString("hex")}`,
    };
    if (cookies.NMTID) header.NMTID = cookies.NMTID;
    const body = encodeNativeEapi(path, {
      ...business,
      csrf_token: cookies.__csrf || "",
      e_r: false,
      header,
    });
    const requestHeaders: Record<string, string> = {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: Object.keys(header)
        .map((key) => `${key}=${header[key]}`)
        .join("; "),
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; WOW64) Chrome/91.0.4472.164 NeteaseMusicDesktop/3.1.29.205117",
    };
    const mutation = MUTATIONS.indexOf(operation) >= 0;
    const attempts = mutation ? 1 : RETRY_DELAYS_MS.length + 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      token.throwIfAborted();
      if (Date.now() < cooldownUntil) throw new NativeSocialError("rate-limited");
      if (options.cookies().MUSIC_U !== cookies.MUSIC_U)
        throw new NativeSocialError("account-changed");
      try {
        const response = await postOnce(path, body, requestHeaders, token);
        if (options.cookies().MUSIC_U !== cookies.MUSIC_U)
          throw new NativeSocialError("account-changed");
        if (response.status === 401 || response.status === 403)
          throw new NativeSocialError("auth-required");
        if (response.status === 429) {
          // 遵守服务端 Retry-After；缺失或无效时在本机冷却一分钟，不继续轮询撞限流
          const retryAfter = response.headers["retry-after"];
          const raw = Array.isArray(retryAfter) ? retryAfter[0] : retryAfter;
          const seconds = raw === undefined ? NaN : Number(raw);
          const requested = Number.isFinite(seconds)
            ? seconds * 1000
            : Date.parse(raw || "") - Date.now();
          cooldownUntil =
            Date.now() +
            Math.max(1000, Number.isFinite(requested) && requested >= 0 ? requested : 60000);
          throw new NativeSocialError("rate-limited");
        }
        if (response.status < 200 || response.status >= 300)
          throw new NativeSocialError(`http-${response.status}`, response.status >= 500);
        let parsed: unknown;
        try {
          parsed = JSON.parse(response.body.toString("utf8"));
        } catch {
          throw new NativeSocialError("invalid-response");
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
          throw new NativeSocialError("invalid-response");
        const record = parsed as Record<string, unknown>;
        if (Number(record.code) === 301 || Number(record.code) === 302)
          throw new NativeSocialError("auth-required");
        if (Number(record.code) !== 200) throw new NativeSocialError(`api-${record.code}`);
        token.throwIfAborted();
        if (options.cookies().MUSIC_U !== cookies.MUSIC_U)
          throw new NativeSocialError("account-changed");
        // 社交通道不接管登录 token，只吸收辅助会话标识
        const setCookie = response.headers["set-cookie"];
        const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
        for (const value of list) {
          const matched = /^NMTID=([^;]+)/.exec(value);
          if (matched && matched[1]) {
            options.mergeCookies({ NMTID: matched[1] });
            break;
          }
        }
        return record;
      } catch (error) {
        if (token.aborted) throw token.reason;
        if (error instanceof NativeSocialError && !error.retryable) throw error;
        if (mutation) throw new NativeSocialError("operation-unknown");
        if (attempt === attempts - 1) throw new NativeSocialError("offline");
        await delay(RETRY_DELAYS_MS[attempt] || 500, token);
      }
    }
    throw new NativeSocialError("offline");
  };
  return { call };
};
