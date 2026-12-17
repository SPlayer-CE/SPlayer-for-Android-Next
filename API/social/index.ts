import type { SocialSendInput } from "../../shared/types/social";
import type { TogetherInboxInvite } from "../../shared/types/together";
import { getSystemConfigValue } from "../config-store";
import { createAccountResolver } from "../together/account";
import { createNativeTransport } from "../together/transport";
import { SocialService } from "./service";

const PEER_ID = /^[1-9]\d{0,19}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface SocialApi {
  /** 处理 /api/social/<operation> 请求，返回可直接序列化的响应体 */
  handle: (operation: string, body: Record<string, unknown>) => Promise<unknown>;
  /** 当前待接受的邀请（同步读取，供一起听轮询附带） */
  inbox: () => TogetherInboxInvite[];
  /** 退出登录或关闭功能时释放服务 */
  stop: () => void;
  /** 渲染层是否在前台；后台才发新邀请通知 */
  setVisible: (value: boolean) => void;
  /** 会话未读总数 */
  unread: () => number;
}

/**
 * 创建私信 HTTP 接口。
 * 与一起听共用开关：关闭时不发起任何社交通道请求，已加载的会话随之释放。
 */
export const createSocialApi = (deps: {
  getCookie: () => string;
  notify: (title: string, body: string) => void;
}): SocialApi => {
  let token = "";
  let nmtid = "";
  const cookies = (): Record<string, string> => {
    const result: Record<string, string> = {};
    for (const part of deps.getCookie().split(";")) {
      const index = part.indexOf("=");
      if (index <= 0) continue;
      const key = part.slice(0, index).trim();
      if (key) result[key] = part.slice(index + 1).trim();
    }
    return { ...result, ...(nmtid ? { NMTID: nmtid } : {}) };
  };
  const transport = createNativeTransport({
    cookies,
    mergeCookies: (next) => {
      if (next.NMTID) nmtid = next.NMTID;
    },
  });
  const service = new SocialService({
    transport,
    token: () => cookies().MUSIC_U || "",
    account: createAccountResolver(transport, () => cookies().MUSIC_U || ""),
    update: () => {
      /* 渲染层按需拉取快照，Node 侧不保留订阅者 */
    },
    notify: deps.notify,
  });

  const enabled = (): boolean => getSystemConfigValue("player.togetherEnabled") === true;

  /** 登录态变化（退出、换号）时释放会话与缓存。 */
  const syncToken = (): void => {
    const current = cookies().MUSIC_U || "";
    if (current === token) return;
    token = current;
    nmtid = "";
    service.logout();
  };

  const ok = <T>(data: T) => ({ ok: true as const, data });
  const fail = (error: string) => ({ ok: false as const, error });

  const pending = new Set<string>();
  /** 同一操作并发时直接拒绝，写请求不排队重放。 */
  const guard = async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    if (pending.has(key)) throw new Error("busy");
    pending.add(key);
    try {
      return await run();
    } finally {
      pending.delete(key);
    }
  };

  const run = async (operation: string, body: Record<string, unknown>): Promise<unknown> => {
    switch (operation) {
      case "start":
        return ok(await service.start());
      case "stop":
        service.stop();
        return ok(null);
      case "background": {
        if (typeof body.enabled !== "boolean") return fail("invalid-input");
        service.setBackground(body.enabled);
        return ok(null);
      }
      case "snapshot":
        return ok(await service.snapshot());
      case "refresh":
        return ok(await guard(operation, () => service.refresh()));
      case "conversations": {
        const offset = body.offset;
        if (
          typeof offset !== "number" ||
          !Number.isInteger(offset) ||
          offset < 0 ||
          offset > 100000
        )
          return fail("invalid-input");
        return ok(await guard(operation, () => service.conversations(offset)));
      }
      case "open":
      case "history": {
        const peerId = body.peerId;
        if (typeof peerId !== "string" || !PEER_ID.test(peerId)) return fail("invalid-input");
        if (operation === "open") return ok(await guard(operation, () => service.open(peerId)));
        const before = body.before;
        if (typeof before !== "number" || !Number.isInteger(before) || before < 0)
          return fail("invalid-input");
        return ok(await guard(operation, () => service.history(peerId, before)));
      }
      case "send": {
        const input: SocialSendInput = {
          peerId: String(body.peerId ?? ""),
          text: String(body.text ?? ""),
          clientId: String(body.clientId ?? ""),
        };
        return ok(await guard(operation, () => service.send(input)));
      }
      case "retry": {
        const messageId = body.messageId;
        if (typeof messageId !== "string" || !messageId || messageId.length > 100)
          return fail("invalid-input");
        return ok(await guard(operation, () => service.retry(messageId)));
      }
      case "localRead": {
        const peerId = body.peerId;
        const time = body.time;
        if (
          typeof peerId !== "string" ||
          !PEER_ID.test(peerId) ||
          typeof time !== "number" ||
          !Number.isInteger(time) ||
          time < 0
        )
          return fail("invalid-input");
        return ok(await guard(operation, () => service.localRead(peerId, time)));
      }
      case "dismissInvite": {
        const peerId = body.peerId;
        const messageId = body.messageId;
        if (
          typeof peerId !== "string" ||
          !PEER_ID.test(peerId) ||
          typeof messageId !== "string" ||
          !messageId ||
          messageId.length > 100
        )
          return fail("invalid-input");
        return ok(await guard(operation, () => service.dismissInvite(peerId, messageId)));
      }
      case "readAll":
        return ok(service.readAll());
      case "inbox":
        return ok(service.inbox());
      default:
        return fail("invalid-input");
    }
  };

  return {
    handle: async (operation, body) => {
      syncToken();
      if (!enabled()) {
        service.stopAll();
        return fail("disabled");
      }
      try {
        return await run(operation, isRecord(body) ? body : {});
      } catch (error) {
        return fail(error instanceof Error ? error.message : "offline");
      }
    },
    inbox: () => service.inbox(),
    stop: () => service.stopAll(),
    setVisible: (value) => service.setVisible(value),
    unread: () => service.unread(),
  };
};
