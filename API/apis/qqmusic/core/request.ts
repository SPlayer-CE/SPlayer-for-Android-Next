/**
 * QM 请求层（Node 12 兼容）
 * 使用 fcg JSON 协议，搜索通过带 zzc 签名的 musics.fcg 发送。
 */

import { createHash } from "crypto";
import { nodeHttpRequest, stripHeaderLineBreaks } from "../../http";
import {
  clearSessionCookies,
  getQQMusicSessionGeneration,
  getSessionCookies,
  replaceQQMusicCookies as replaceSessionQQMusicCookies,
  saveSessionCookies,
} from "../../sessions";
import { QM_API_URL, QM_HEADERS, SESSION_TTL, getCommonParams } from "./config";
import { sessionToCookieHeader } from "./credential";

export { getQQMusicSessionGeneration };

interface SessionCache {
  uid?: string;
  sid?: string;
  userip?: string;
  expireAt: number;
}

let session: SessionCache = { expireAt: 0 };
let initPromise: Promise<void> | null = null;
let clientSessionEpoch = 0;

const invalidateSession = (): void => {
  clientSessionEpoch++;
  session = { expireAt: 0 };
};

/** 读取持久化存储中的 QM cookies */
export const getQQMusicCookies = (): Record<string, string> => getSessionCookies("qqmusic");

/** 更新 QM cookies 并落盘（保留未覆盖字段，仅用于同账号刷票） */
export const mergeQQMusicCookies = (cookies: Record<string, string>): void => {
  const current = getQQMusicCookies();
  const merged = { ...current, ...cookies };
  saveSessionCookies("qqmusic", merged);
  invalidateSession();
  console.info(`[qm-cookie] 已保存 Cookie (${Object.keys(merged).length} 个字段)`);
};

/** 彻底替换 QM cookies 登录态（先清空旧凭据/refresh token 再写入新会话） */
export const replaceQQMusicCookies = (cookies: Record<string, string>): void => {
  replaceSessionQQMusicCookies(cookies);
  invalidateSession();
  const next = getQQMusicCookies();
  console.info(`[qm-cookie] 已替换 QM Session (${Object.keys(next).length} 个字段)`);
};

/** 清空 QM cookies 登录态 */
export const clearQQMusicCookies = (): void => {
  clearSessionCookies("qqmusic");
  invalidateSession();
  console.info("[qm-cookie] 已清空 QM Session");
};

/** 提取当前登录 uin（纯数字形式） */
export const getQQMusicUin = (): string => {
  const cookies = getQQMusicCookies();
  const raw = cookies.qm_str_musicid || cookies.uin || cookies.wxuin || cookies.p_uin || "";
  return raw ? raw.replace(/^o/, "") : "0";
};

/** QM 业务错误（区分服务端明确鉴权失败与网络/HTTP 异常） */
export class QQMusicApiError extends Error {
  constructor(
    readonly outerCode: number,
    readonly innerCode: number,
  ) {
    super(`QM API 错误: outer=${outerCode} inner=${innerCode}`);
    this.name = "QQMusicApiError";
  }

  /** 是否为服务端明确返回的鉴权失效错误 */
  get isAuthError(): boolean {
    return (
      (this.outerCode === 0 && (this.innerCode === 1000 || this.innerCode === 2001)) ||
      this.outerCode === 1000 ||
      this.outerCode === 2001
    );
  }
}

/** 判断异常是否为服务端明确返回的 QM 鉴权失效 */
export const isQQMusicAuthError = (error: unknown): error is QQMusicApiError =>
  error instanceof QQMusicApiError && error.isAuthError;

/** 内部包装：标识刷票阶段的网络异常，避免被外层重试循环覆盖为鉴权失效错误 */
class RefreshNetworkError extends Error {
  constructor(readonly causeError: unknown) {
    super(causeError instanceof Error ? causeError.message : String(causeError));
  }
}

const MAX_RETRY = 2;
const RETRY_BACKOFF = 300;

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface FcgResponse {
  code?: number;
  request?: { code?: number; data?: unknown };
  [key: string]: unknown;
}

export interface QMRequestOptions {
  /** 是否在请求前初始化客户端会话 */
  session?: boolean;
  /** 追加到 comm 的字段（如 tmeLoginType） */
  comm?: Record<string, unknown>;
  /** 是否需要携带用户认证凭据 */
  auth?: boolean;
  /** 是否允许在收到鉴权错误时自动刷新凭据 */
  autoRefresh?: boolean;
  /** 是否使用带 zzc 签名的 musics.fcg 网关 */
  signed?: boolean;
}

const postRaw = async (
  body: unknown,
  extraHeaders?: Record<string, string>,
  useAuth = true,
  signed = false,
): Promise<FcgResponse> => {
  const cookies = useAuth ? getQQMusicCookies() : {};
  const rawCookieStr = sessionToCookieHeader(cookies);
  const cookieStr = rawCookieStr ? stripHeaderLineBreaks(rawCookieStr) : undefined;
  const payload = JSON.stringify(body);
  const url = new URL(signed ? "musics.fcg" : QM_API_URL, QM_API_URL);
  if (signed) {
    // 签名必须基于实际发送的 JSON 字符串，重新序列化会改变校验结果。
    const hash = createHash("sha1").update(payload).digest("hex");
    const prefix = [23, 14, 6, 36, 16, 7, 19].map((index) => hash[index]).join("");
    const suffix = [16, 1, 32, 12, 19, 27, 8, 5].map((index) => hash[index]).join("");
    const mask = [
      89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179,
    ];
    const middle = Buffer.from(
      mask.map((value, index) => value ^ parseInt(hash.slice(index * 2, index * 2 + 2), 16)),
    )
      .toString("base64")
      .replace(/[/+=]/g, "");
    url.searchParams.set("sign", `zzc${prefix}${middle}${suffix}`.toLowerCase());
  }

  const res = await nodeHttpRequest(url.toString(), {
    method: "POST",
    headers: {
      ...QM_HEADERS,
      ...(cookieStr ? { Cookie: cookieStr } : { Cookie: "tmeLoginType=-1;" }),
      ...extraHeaders,
    },
    body: payload,
    timeoutMs: 8000,
  });
  if (!res.ok) {
    throw new Error(`QM HTTP ${res.status}`);
  }
  return res.json<FcgResponse>();
};

const ensureSession = (): Promise<void> => {
  if (session.uid && session.expireAt > Date.now()) return Promise.resolve();
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const epoch = clientSessionEpoch;
    const generation = getQQMusicSessionGeneration();
    try {
      const uin = getQQMusicUin();
      const body = {
        comm: {
          ...getCommonParams(),
          ...(uin && uin !== "0" ? { uin } : {}),
        },
        request: {
          module: "music.getSession.session",
          method: "GetSession",
          param: { caller: 0, uid: uin, vkey: 0 },
        },
      };
      const data = await postRaw(body);
      if (
        epoch === clientSessionEpoch &&
        generation === getQQMusicSessionGeneration() &&
        data.code === 0 &&
        data.request?.code === 0
      ) {
        const info =
          ((data.request.data as { session?: Partial<SessionCache> }) ?? {}).session ?? {};
        session = {
          uid: info.uid,
          sid: info.sid,
          userip: info.userip,
          expireAt: Date.now() + SESSION_TTL,
        };
      }
    } catch {
      // session 失败不阻塞后续调用，大部分接口无 session 也能回结果
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
};

/**
 * 发送一次 QM fcg 请求
 * @param module - 业务 module
 * @param method - 业务 method
 * @param param - 业务 param
 * @param options - 请求选项
 * @returns request.data 的业务数据段
 */
export const qmRequest = async <T = unknown>(
  module: string,
  method: string,
  param: Record<string, unknown>,
  options: QMRequestOptions = {},
): Promise<T> => {
  const useSession = options.session !== false;
  if (useSession) await ensureSession();

  const useAuth = options.auth !== false;
  let triedRefresh = false;

  const buildComm = () => {
    const cookies = getQQMusicCookies();
    const musickey = useAuth ? cookies.qm_keyst || cookies.qqmusic_key : undefined;
    const uin = useAuth ? getQQMusicUin() : undefined;
    const loginType =
      cookies.tmeLoginType !== undefined
        ? Number(cookies.tmeLoginType)
        : musickey?.startsWith("W_X")
          ? 1
          : 2;

    return {
      ...getCommonParams(),
      ...(uin && uin !== "0" ? { uin, qq: uin } : {}),
      ...(musickey ? { authst: musickey, tmeLoginType: loginType } : {}),
      ...(useSession && session.uid ? { uid: session.uid } : {}),
      ...(useSession && session.sid ? { sid: session.sid } : {}),
      ...(useSession && session.userip ? { userip: session.userip } : {}),
      ...(options.comm ?? {}),
    };
  };

  let lastErr: unknown;
  for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
    try {
      const attemptGeneration = getQQMusicSessionGeneration();
      const attemptUin = useAuth ? getQQMusicUin() : "0";
      const comm = buildComm();
      const body = { comm, request: { module, method, param } };
      const data = await postRaw(body, undefined, useAuth, options.signed);
      const outerCode = data.code ?? 0;
      const innerCode = data.request?.code ?? 0;

      const isAuthError =
        useAuth &&
        attemptUin !== "0" &&
        ((outerCode === 0 && (innerCode === 1000 || innerCode === 2001)) ||
          outerCode === 1000 ||
          outerCode === 2001);
      if (isAuthError && options.autoRefresh !== false && !triedRefresh) {
        triedRefresh = true;
        if (getQQMusicSessionGeneration() !== attemptGeneration) {
          // 请求期间会话已变更：若是并发请求刚刷新了同账号凭据则重试，若已登出或换号则放弃刷新
          if (getQQMusicUin() === attemptUin && attemptUin !== "0") {
            invalidateSession();
            attempt = -1;
            continue;
          }
          throw new QQMusicApiError(outerCode, innerCode);
        }

        console.warn(
          `[qm-request] 接口被拒绝 (outer=${outerCode} inner=${innerCode})，尝试自动刷新凭据...`,
        );
        invalidateSession();

        const refreshResult = await refreshQMCredentialWithStatus();
        if (refreshResult.status === "refreshed") {
          console.info("[qm-request] 凭据刷新成功，重试当前请求");
          attempt = -1;
          continue;
        }
        if (refreshResult.status === "network_error") {
          throw new RefreshNetworkError(refreshResult.error);
        }
      }

      if (outerCode !== 0 || innerCode !== 0) {
        throw new QQMusicApiError(outerCode, innerCode);
      }
      return data.request?.data as T;
    } catch (err) {
      if (err instanceof RefreshNetworkError) {
        throw err.causeError;
      }
      lastErr = err;
      if (isQQMusicAuthError(err)) {
        throw err;
      }
      if (attempt < MAX_RETRY) await delay(RETRY_BACKOFF);
    }
  }
  throw lastErr;
};

/** 调试用：取当前 session 快照 */
export const getQMSession = (): Readonly<SessionCache> => session;

interface RefreshCredentialData {
  musickey?: string;
  openid?: string;
  unionid?: string;
  refresh_token?: string;
  access_token?: string;
  expired_at?: number;
  musicid?: number;
  str_musicid?: string;
  refresh_key?: string;
  musickeyCreateTime?: number;
  encryptUin?: string;
  loginType?: number;
}

type RefreshCredentialOutcome =
  | { status: "refreshed" }
  | { status: "rejected" }
  | { status: "stale" }
  | { status: "network_error"; error: unknown };

const performRefreshCredential = async (
  expectedGeneration: number,
): Promise<RefreshCredentialOutcome> => {
  if (getQQMusicSessionGeneration() !== expectedGeneration) {
    return { status: "stale" };
  }
  const cookies = getQQMusicCookies();
  const uin = getQQMusicUin();
  const musickey = cookies.qm_keyst || cookies.qqmusic_key;
  if (!uin || uin === "0" || !musickey) return { status: "rejected" };

  const loginType = Number(cookies.tmeLoginType) || (musickey.startsWith("W_X") ? 1 : 2);
  const refreshKey = cookies.qm_refresh_key || "";

  let param: Record<string, unknown>;
  if (loginType === 1) {
    param = {
      openid: cookies.wxopenid || cookies.psrf_qqopenid || "",
      refresh_token: cookies.wxrefresh_token || cookies.psrf_qqrefresh_token || "",
      str_musicid: cookies.qm_str_musicid || uin,
      musickey,
      unionid: cookies.psrf_qqunionid || "",
      refresh_key: refreshKey,
      loginMode: 2,
    };
  } else {
    param = {
      openid: cookies.psrf_qqopenid || cookies.wxopenid || "",
      access_token: cookies.psrf_qqaccess_token || "",
      refresh_token: cookies.psrf_qqrefresh_token || cookies.wxrefresh_token || "",
      expired_in: Number(cookies.psrf_access_token_expiresAt) || 0,
      musicid: Number(uin) || 0,
      musickey,
      refresh_key: refreshKey,
      loginMode: 2,
    };
  }

  try {
    const resp = await postRaw({
      comm: {
        ...getCommonParams(),
        ...(uin !== "0" ? { uin, qq: uin } : {}),
        authst: musickey,
        tmeLoginType: loginType,
      },
      request: {
        module: "music.login.LoginServer",
        method: "Login",
        param,
      },
    });
    // 刷票返回后校验 sessionGeneration，若期间已登出或换号则放弃回写防复活旧号
    if (getQQMusicSessionGeneration() !== expectedGeneration) {
      console.info("[qm-refresh] 刷新期间会话已变更，放弃回写旧凭据");
      return { status: "stale" };
    }
    const inner = resp.request;
    if (resp.code !== 0 || inner?.code !== 0) {
      console.warn("[qm-refresh] 刷新被拒绝:", JSON.stringify(inner ?? resp));
      return { status: "rejected" };
    }
    const data = inner?.data as RefreshCredentialData | undefined;
    if (!data?.musickey) return { status: "rejected" };

    const refreshed: Record<string, string> = {
      qm_keyst: data.musickey,
      qqmusic_key: data.musickey,
      tmeLoginType: String(data.loginType ?? loginType),
    };
    if (data.str_musicid || data.musicid) {
      const musicId = String(data.str_musicid || data.musicid).replace(/^o/, "");
      refreshed.qm_str_musicid = musicId;
      refreshed.uin = musicId;
      if (loginType === 1) refreshed.wxuin = musicId;
    }
    if (data.encryptUin) refreshed.euin = data.encryptUin;
    if (data.openid) refreshed[loginType === 1 ? "wxopenid" : "psrf_qqopenid"] = data.openid;
    if (data.unionid) refreshed.psrf_qqunionid = data.unionid;
    if (data.refresh_token)
      refreshed[loginType === 1 ? "wxrefresh_token" : "psrf_qqrefresh_token"] = data.refresh_token;
    if (data.access_token) refreshed.psrf_qqaccess_token = data.access_token;
    if (data.expired_at) refreshed.psrf_access_token_expiresAt = String(data.expired_at);
    if (data.musickeyCreateTime)
      refreshed.psrf_musickey_createtime = String(data.musickeyCreateTime);
    if (data.refresh_key) refreshed.qm_refresh_key = data.refresh_key;

    if (getQQMusicSessionGeneration() !== expectedGeneration) {
      console.info("[qm-refresh] 回写前会话已变更，放弃回写旧凭据");
      return { status: "stale" };
    }

    mergeQQMusicCookies(refreshed);
    console.info("[qm-refresh] musickey 刷新成功", { uin });
    return { status: "refreshed" };
  } catch (err) {
    console.warn("[qm-refresh] musickey 刷新失败:", err);
    return { status: "network_error", error: err };
  }
};

let refreshPromise: Promise<RefreshCredentialOutcome> | null = null;
let refreshGeneration = -1;

const refreshQMCredentialWithStatus = async (): Promise<RefreshCredentialOutcome> => {
  const generation = getQQMusicSessionGeneration();
  if (refreshPromise && refreshGeneration === generation) return refreshPromise;
  const promise: Promise<RefreshCredentialOutcome> = performRefreshCredential(generation).finally(
    () => {
      if (refreshPromise === promise) {
        refreshPromise = null;
        refreshGeneration = -1;
      }
    },
  );
  refreshPromise = promise;
  refreshGeneration = generation;
  return promise;
};

/**
 * 刷新 QM 凭据（内置并发安全互斥锁与会话代际防回写校验）
 * @returns 刷新成功返回 true；失败返回 false
 */
export const refreshQMCredential = async (): Promise<boolean> => {
  const result = await refreshQMCredentialWithStatus();
  return result.status === "refreshed";
};
