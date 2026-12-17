import { CancelToken, type NativeTransport } from "./transport";

/** 账号 ID 缓存时长；同一登录 token 下不重复请求账号接口 */
const ACCOUNT_TTL_MS = 5 * 60 * 1000;
const PEER_ID = /^[1-9]\d{0,19}$/;

export type AccountResolver = () => Promise<{
  accountId: string;
  status: "online" | "auth-required";
}>;

/**
 * 解析当前登录账号。
 * 只读 PC eapi 账号接口；结果按登录 token 缓存，token 变化即失效。
 * @param transport - 社交通道传输
 * @param getToken - 取当前登录 token（MUSIC_U）
 */
export const createAccountResolver = (
  transport: NativeTransport,
  getToken: () => string,
): AccountResolver => {
  let cache: { token: string; id: string; at: number } | null = null;
  return async () => {
    const token = getToken();
    if (!token) return { accountId: "", status: "auth-required" };
    if (cache && cache.token === token && Date.now() - cache.at < ACCOUNT_TTL_MS)
      return { accountId: cache.id, status: "online" };
    const body = await transport.call("account", {}, new CancelToken());
    const account = body.account;
    const raw =
      account && typeof account === "object" ? (account as { id?: unknown }).id : undefined;
    const id = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : "";
    if (!PEER_ID.test(id)) return { accountId: "", status: "auth-required" };
    cache = { token, id, at: Date.now() };
    return { accountId: id, status: "online" };
  };
};
