import { randomBytes } from "crypto";
import http, { type IncomingMessage } from "http";
import https from "https";
import { gunzipSync, inflateSync } from "zlib";

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/** 轻量可取消令牌（兼容 Node 12，无 AbortController 依赖） */
export interface CancelToken {
  readonly aborted: boolean;
  abort: () => void;
  onAbort: (listener: () => void) => () => void;
}

/**
 * 创建可取消令牌，用于在关闭弹窗或切换账号时中止在途 HTTP 请求
 * @returns 可取消令牌实例
 */
export const createCancelToken = (): CancelToken => {
  let aborted = false;
  const listeners = new Set<() => void>();
  return {
    get aborted() {
      return aborted;
    },
    abort() {
      if (aborted) return;
      aborted = true;
      for (const listener of Array.from(listeners)) {
        try {
          listener();
        } catch {
          /* 单个监听异常不影响其余取消回调 */
        }
      }
      listeners.clear();
    },
    onAbort(listener: () => void) {
      if (aborted) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/**
 * 生成 RFC 4122 v4 UUID（兼容 Node 12，不依赖 crypto.randomUUID）
 * @returns 标准 UUID 字符串
 */
export const randomUuidV4 = (): string => {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/**
 * 判断对象自身是否包含指定属性（兼容 Node 12，不依赖 Object.hasOwn）
 * @param obj - 目标对象
 * @param key - 属性名
 * @returns 是否为自身属性
 */
export const hasOwn = (obj: object, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * 剥离 HTTP 头部中的换行符（CR/LF），防止 CRLF 头注入
 * @param value - 原始字符串
 * @returns 清理后的字符串
 */
export const stripHeaderLineBreaks = (value: string): string => value.replace(/[\r\n]+/g, "");

/**
 * 将 Cookie 字符串解析为键值对对象（剥离 CR/LF 并校验 Cookie 名防止头注入）
 * @param raw - 原始 Cookie 文本（支持分号或换行分隔）
 * @returns 解析后的键值对
 */
export const parseCookieString = (raw: string | undefined): Record<string, string> => {
  if (!raw) return {};
  const obj: Record<string, string> = {};
  for (const part of raw.split(/;|\r\n|\r|\n/)) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = stripHeaderLineBreaks(part.slice(0, eq)).trim();
    const value = stripHeaderLineBreaks(part.slice(eq + 1)).trim();
    if (!key || UNSAFE_KEYS.has(key) || !COOKIE_NAME_RE.test(key)) continue;
    obj[key] = value;
  }
  return obj;
};

export interface NodeHttpRequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  redirect?: "follow" | "manual";
  maxRedirects?: number;
  cancelToken?: CancelToken;
}

export interface NodeHttpResponse {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  buffer: Buffer;
  text: () => string;
  json: <T = unknown>() => T;
}

const decodeBodyBuffer = (raw: Buffer, encoding: string | undefined): Buffer => {
  if (raw.length === 0 || !encoding) return raw;
  const normalized = encoding.toLowerCase();
  if (normalized.includes("gzip")) return gunzipSync(raw);
  if (normalized.includes("deflate")) return inflateSync(raw);
  return raw;
};

const normalizeHeaders = (
  rawHeaders: IncomingMessage["headers"],
): { headers: Record<string, string>; setCookies: string[] } => {
  const headers: Record<string, string> = {};
  const rawSetCookie = rawHeaders["set-cookie"];
  const setCookies = Array.isArray(rawSetCookie)
    ? rawSetCookie
    : typeof rawSetCookie === "string"
      ? [rawSetCookie]
      : [];
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue;
    headers[key.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
  }
  return { headers, setCookies };
};

const hasHeaderIgnoreCase = (headers: Record<string, string>, target: string): boolean => {
  const lower = target.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
};

const CROSS_ORIGIN_SENSITIVE_HEADERS = new Set(["cookie", "authorization", "proxy-authorization"]);

const BODY_HEADERS = new Set(["content-length", "content-type", "transfer-encoding"]);

const getEffectivePort = (url: URL): string =>
  url.port || (url.protocol === "https:" ? "443" : url.protocol === "http:" ? "80" : "");

const isSameOrigin = (a: URL, b: URL): boolean =>
  a.protocol === b.protocol &&
  a.hostname.toLowerCase() === b.hostname.toLowerCase() &&
  getEffectivePort(a) === getEffectivePort(b);

const stripHeadersIgnoreCase = (
  headers: Record<string, string> | undefined,
  blockedLower: Set<string>,
): Record<string, string> => {
  if (!headers) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (blockedLower.has(key.toLowerCase())) continue;
    result[key] = value;
  }
  return result;
};

const performNodeHttpRequest = (
  url: string,
  options: NodeHttpRequestOptions,
  deadline: number,
  totalTimeoutMs: number,
): Promise<NodeHttpResponse> =>
  new Promise((resolve, reject) => {
    const cancelToken = options.cancelToken;
    if (cancelToken?.aborted) {
      reject(new Error("Request aborted"));
      return;
    }

    const remainingBeforeSend = deadline - Date.now();
    if (remainingBeforeSend <= 0) {
      reject(new Error(`HTTP timeout after ${totalTimeoutMs}ms`));
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (error) {
      reject(error);
      return;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      reject(new Error(`Unsupported protocol: ${parsed.protocol}`));
      return;
    }

    const method = options.method ?? "GET";
    const bodyBuffer =
      options.body === undefined
        ? undefined
        : Buffer.isBuffer(options.body)
          ? options.body
          : Buffer.from(options.body, "utf8");

    const requestHeaders: Record<string, string> = { ...(options.headers ?? {}) };
    if (
      bodyBuffer !== undefined &&
      !hasHeaderIgnoreCase(requestHeaders, "content-length") &&
      !hasHeaderIgnoreCase(requestHeaders, "transfer-encoding")
    ) {
      requestHeaders["Content-Length"] = String(bodyBuffer.length);
    }

    const redirectMode = options.redirect ?? "follow";
    const redirectsLeft = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
    const client = (parsed.protocol === "https:" ? https : http) as typeof http;

    let settled = false;
    let offAbort = () => {};
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      offAbort();
      offAbort = () => {};
    };

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const succeed = (result: NodeHttpResponse) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const req = client.request(
      parsed,
      { method, headers: requestHeaders, timeout: remainingBeforeSend },
      (response: IncomingMessage) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (
          redirectMode === "follow" &&
          status >= 300 &&
          status < 400 &&
          typeof location === "string" &&
          location
        ) {
          response.on("error", () => {
            /* 忽略被丢弃的 3xx 响应流错误 */
          });
          response.resume();
          if (redirectsLeft <= 0) {
            fail(new Error("Too many redirects"));
            return;
          }

          let nextParsed: URL;
          try {
            nextParsed = new URL(location, url);
          } catch (error) {
            fail(
              new Error(
                `Invalid redirect Location: ${error instanceof Error ? error.message : String(error)}`,
              ),
            );
            return;
          }
          if (nextParsed.protocol !== "http:" && nextParsed.protocol !== "https:") {
            fail(new Error(`Unsupported redirect protocol: ${nextParsed.protocol}`));
            return;
          }

          if (deadline - Date.now() <= 0) {
            fail(new Error(`HTTP timeout after ${totalTimeoutMs}ms`));
            return;
          }

          cleanup();
          const keepBody = status === 307 || status === 308;
          const nextMethod: "GET" | "POST" = keepBody ? method : "GET";
          const nextBody = keepBody ? options.body : undefined;
          const headersToStrip = new Set<string>();
          if (!isSameOrigin(parsed, nextParsed)) {
            for (const key of CROSS_ORIGIN_SENSITIVE_HEADERS) headersToStrip.add(key);
          }
          if (!keepBody) {
            for (const key of BODY_HEADERS) headersToStrip.add(key);
          }
          const nextHeaders = stripHeadersIgnoreCase(options.headers, headersToStrip);

          performNodeHttpRequest(
            nextParsed.toString(),
            {
              ...options,
              method: nextMethod,
              headers: nextHeaders,
              body: nextBody,
              maxRedirects: redirectsLeft - 1,
            },
            deadline,
            totalTimeoutMs,
          ).then(succeed, fail);
          return;
        }

        const chunks: Buffer[] = [];
        let received = 0;
        response.on("data", (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          received += buf.length;
          if (received > MAX_RESPONSE_BYTES) {
            req.destroy();
            fail(new Error("Response too large"));
            return;
          }
          chunks.push(buf);
        });
        response.on("end", () => {
          try {
            const { headers, setCookies } = normalizeHeaders(response.headers);
            const buffer = decodeBodyBuffer(Buffer.concat(chunks), headers["content-encoding"]);
            succeed({
              ok: status >= 200 && status < 300,
              status,
              headers,
              setCookies,
              buffer,
              text: () => buffer.toString("utf8"),
              json: <T = unknown>() => JSON.parse(buffer.toString("utf8")) as T,
            });
          } catch (error) {
            fail(error);
          }
        });
        response.on("aborted", () => {
          fail(new Error("HTTP response aborted"));
        });
        response.on("close", () => {
          if (!response.complete) {
            fail(new Error("HTTP response closed prematurely"));
          }
        });
        response.on("error", fail);
      },
    );

    // 额外总超时兜底（socket timeout 仅监测空闲，慢响应与重定向链共享总截止时间）
    timer = setTimeout(() => {
      req.destroy();
      fail(new Error(`HTTP timeout after ${totalTimeoutMs}ms`));
    }, remainingBeforeSend);
    if (typeof timer.unref === "function") timer.unref();

    req.on("timeout", () => {
      req.destroy();
      fail(new Error(`HTTP socket timeout after ${totalTimeoutMs}ms`));
    });
    req.on("error", fail);

    if (cancelToken) {
      offAbort = cancelToken.onAbort(() => {
        req.destroy();
        fail(new Error("Request aborted"));
      });
    }

    if (bodyBuffer !== undefined) {
      req.write(bodyBuffer);
    }
    req.end();
  });

/**
 * 基于 Node 原生 http/https 的请求封装（兼容 Node 12.19，自动走 public-dns）
 * @param url - 完整 http(s) URL
 * @param options - 请求参数
 * @returns HTTP 响应对象（含原始缓冲、Set-Cookie 数组与文本/JSON 解码器）
 */
export const nodeHttpRequest = (
  url: string,
  options: NodeHttpRequestOptions = {},
): Promise<NodeHttpResponse> => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  return performNodeHttpRequest(url, options, deadline, timeoutMs);
};
