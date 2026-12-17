import https from "https";
import type {
  TogetherControl,
  TogetherInboxInvite,
  TogetherInvitePreview,
  TogetherPlaybackState,
  TogetherQueueEdit,
  TogetherResult,
  TogetherSnapshot,
} from "../../shared/types/together";
import {
  isTogetherShortLink,
  parseTogetherLink,
  parseTogetherSongId,
} from "../../shared/utils/togetherLink";
import { getSystemConfigValue } from "../config-store";
import { createAccountResolver } from "./account";
import { decodeInboxInvites, decodeRoomSongs } from "./codec";
import { emptyTogetherSnapshot, TogetherRoomService } from "./service";
import { CancelToken, createNativeTransport } from "./transport";

/** 邀请有效期：与官方客户端一致，超过十分钟的邀请不再接受 */
const INVITE_TTL_MS = 10 * 60 * 1000;
/** 播放状态外推上限：渲染层每 2 秒上报一次，冻结时避免心跳位置无限漂移 */
const PLAYBACK_EXTRAPOLATE_MS = 10 * 1000;
const LINK_RESOLVE_TIMEOUT_MS = 8000;
const LINK_RESOLVE_MAX_HOPS = 3;

const ROOM_ID = /^[A-Za-z0-9_-]{1,128}$/;
const PEER_ID = /^[1-9]\d{0,19}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asPeer = (value: unknown): string | undefined =>
  typeof value === "string" && PEER_ID.test(value) ? value : undefined;

const asRoom = (value: unknown): string | undefined =>
  typeof value === "string" && ROOM_ID.test(value) ? value : undefined;

const asPlayback = (value: unknown): TogetherPlaybackState | undefined => {
  if (!isRecord(value)) return undefined;
  const songId = asPeer(value.songId);
  const progressMs = value.progressMs;
  if (
    !songId ||
    typeof value.playing !== "boolean" ||
    typeof value.ready !== "boolean" ||
    typeof value.finished !== "boolean" ||
    typeof progressMs !== "number" ||
    !Number.isFinite(progressMs) ||
    progressMs < 0
  )
    return undefined;
  return {
    songId,
    playing: value.playing,
    progressMs,
    ready: value.ready,
    finished: value.finished,
  };
};

const parseCookie = (raw: string): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) result[key] = value;
  }
  return result;
};

/** 只读取重定向位置，不带登录 Cookie，也不下载跳转后的页面。 */
const readRedirect = (url: string, token: CancelToken): Promise<string | undefined> =>
  new Promise((resolve, reject) => {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      reject(new Error("invalid-input"));
      return;
    }
    const request = https.request(
      {
        host: target.hostname,
        path: `${target.pathname}${target.search}`,
        method: "GET",
        headers: { "User-Agent": "Mozilla/5.0" },
        agent: false,
        servername: target.hostname,
      },
      (response) => {
        response.resume();
        const location = response.headers.location;
        const status = response.statusCode || 0;
        response.on("end", () => {
          off();
          if ([301, 302, 303, 307, 308].indexOf(status) < 0 || !location) {
            resolve(undefined);
            return;
          }
          try {
            resolve(new URL(location, url).href);
          } catch {
            resolve(undefined);
          }
        });
      },
    );
    const off = token.onAbort(() => {
      request.destroy();
      reject(token.reason);
    });
    request.setTimeout(LINK_RESOLVE_TIMEOUT_MS, () => {
      request.destroy(new Error("request-timeout"));
    });
    request.on("error", (error) => {
      off();
      reject(error);
    });
    request.end();
  });

export interface TogetherApi {
  /** 处理 /api/together/<operation> 请求，返回可直接序列化的响应体 */
  handle: (operation: string, body: Record<string, unknown>) => Promise<unknown>;
}

interface Deps {
  /** 当前 NCM 登录 Cookie 串；变化时房间与缓存一并释放 */
  getCookie: () => string;
  /** 待接受邀请（由消息服务提供）；未接入时为空 */
  inbox?: () => TogetherInboxInvite[];
  /** 上报渲染层是否在前台（决定新邀请走弹窗还是系统通知） */
  visible?: (value: boolean) => void;
  /** 会话未读总数（由消息服务提供） */
  unread?: () => number;
}

/**
 * 创建一起听 HTTP 接口。
 * 开关关闭时不发起任何社交通道请求，已加入的房间随之释放。
 */
export const createTogetherApi = (deps: Deps): TogetherApi => {
  let token = "";
  let nmtid = "";
  let reported: { state: TogetherPlaybackState; at: number } | null = null;
  let latest: TogetherSnapshot = emptyTogetherSnapshot();
  let revision = 0;

  const cookies = (): Record<string, string> => ({
    ...parseCookie(deps.getCookie()),
    ...(nmtid ? { NMTID: nmtid } : {}),
  });

  const transport = createNativeTransport({
    cookies,
    mergeCookies: (next) => {
      if (next.NMTID) nmtid = next.NMTID;
    },
  });

  const account = createAccountResolver(transport, () => cookies().MUSIC_U || "");

  const playback = (): TogetherPlaybackState => {
    if (!reported)
      return { songId: "", playing: false, progressMs: 0, ready: false, finished: false };
    const { state, at } = reported;
    const elapsed = state.playing
      ? Math.min(PLAYBACK_EXTRAPOLATE_MS, Math.max(0, Date.now() - at))
      : 0;
    return { ...state, progressMs: state.progressMs + elapsed };
  };

  const reportPlayback = (state: TogetherPlaybackState): void => {
    reported = { state, at: Date.now() };
  };

  const service = new TogetherRoomService({
    account,
    transport,
    update: (snapshot) => {
      latest = snapshot;
      revision++;
    },
    playback,
    autoRecommend: () => getSystemConfigValue("player.togetherAutoRecommend") !== false,
    songSource: () => {
      const value = getSystemConfigValue("player.togetherSongSource");
      return value === "room" || value === "history" ? value : "recommended";
    },
  });

  const enabled = (): boolean => getSystemConfigValue("player.togetherEnabled") === true;

  /** 登录态变化（退出、换号）时释放房间；账号缓存随 token 失效。 */
  const syncToken = (): void => {
    const current = cookies().MUSIC_U || "";
    if (current === token) return;
    token = current;
    nmtid = "";
    reported = null;
    service.stop();
  };

  const ok = <T>(data: T): TogetherResult<T> & { rev: number } => ({
    ok: true,
    data,
    rev: revision,
  });
  const fail = (error: string): TogetherResult<never> => ({ ok: false, error });

  const asControl = (value: unknown): TogetherControl | undefined => {
    if (!isRecord(value)) return undefined;
    const action = value.action;
    if (action === "pause" || action === "resume" || action === "next" || action === "previous")
      return { action };
    if (action === "seek") {
      const positionMs = value.positionMs;
      if (
        typeof positionMs !== "number" ||
        !Number.isFinite(positionMs) ||
        positionMs < 0 ||
        positionMs > 86400000
      )
        return undefined;
      return { action, positionMs };
    }
    if (action === "goto") {
      const songId = asPeer(value.songId);
      return songId ? { action, songId } : undefined;
    }
    return undefined;
  };

  const asQueueEdit = (value: unknown): TogetherQueueEdit | undefined => {
    if (!isRecord(value)) return undefined;
    if (value.action === "clear") return { action: "clear" };
    const songId = asPeer(value.songId);
    if (!songId) return undefined;
    if (value.action === "remove") return { action: "remove", songId };
    if (value.action === "move") {
      const beforeId = value.beforeId === undefined ? undefined : asPeer(value.beforeId);
      if (value.beforeId !== undefined && !beforeId) return undefined;
      return { action: "move", songId, ...(beforeId ? { beforeId } : {}) };
    }
    return undefined;
  };

  const asSongIds = (value: unknown, allowEmpty = false): string[] | undefined => {
    if (!Array.isArray(value) || value.length > 500 || (!allowEmpty && value.length === 0))
      return undefined;
    const result: string[] = [];
    for (const item of value) {
      const id = asPeer(item);
      if (!id) return undefined;
      result.push(id);
    }
    return result;
  };

  /** 拉取会话列表里的待接受邀请；只读最新消息，不拉历史。 */
  const loadInbox = async (): Promise<TogetherInboxInvite[]> => {
    const current = await account();
    if (!current.accountId) throw new Error("auth-required");
    const body = await transport.call(
      "conversations",
      { offset: 0, limit: 30, total: "true" },
      new CancelToken(),
    );
    return decodeInboxInvites(body, current.accountId, Date.now() - INVITE_TTL_MS);
  };

  /** 预览只读，不连接、接管房间或建立心跳；部分元数据不可用不影响用户确认入房。 */
  const previewInvite = async (
    invitation: { roomId: string; inviterId: string },
    songId?: string,
  ): Promise<TogetherInvitePreview> => {
    const current = await account();
    if (!current.accountId) throw new Error("auth-required");
    const { roomId, inviterId } = invitation;
    if (inviterId === current.accountId) throw new Error("invalid-input");
    const preview: TogetherInvitePreview = { inviter: { id: inviterId, name: inviterId } };
    const token = new CancelToken();
    const results = await Promise.allSettled([
      transport.call("userDetail", { all: "true", userId: inviterId }, token),
      songId
        ? transport.call(
            "roomSongs",
            { c: JSON.stringify([{ id: songId }]), ids: JSON.stringify([songId]) },
            token,
          )
        : Promise.resolve(null),
      transport.call("roomCheck", { roomId }, token),
    ]);
    for (const result of results) {
      if (
        result.status === "rejected" &&
        result.reason instanceof Error &&
        ["auth-required", "account-changed"].includes(result.reason.message)
      )
        throw result.reason;
    }
    const [profile, song, check] = results;
    if (profile.status === "fulfilled" && isRecord(profile.value?.profile)) {
      const value = profile.value.profile;
      if (
        String(value.userId) === inviterId &&
        typeof value.nickname === "string" &&
        value.nickname.length <= 500
      ) {
        preview.inviter = {
          id: inviterId,
          name: value.nickname,
          ...(typeof value.avatarUrl === "string" && value.avatarUrl.length <= 2048
            ? { avatar: value.avatarUrl }
            : {}),
        };
      }
    }
    if (song.status === "fulfilled" && song.value && songId)
      preview.song = decodeRoomSongs(song.value).find((item) => item.id === songId);
    if (check.status === "fulfilled" && isRecord(check.value?.data)) {
      const data = check.value.data;
      if (typeof data.joinable === "boolean") preview.joinable = data.joinable;
      if (typeof data.copywriting === "string" && data.copywriting.length <= 500)
        preview.hint = data.copywriting;
    }
    return preview;
  };

  /** 解析短链指向的房间；最多三次跳转，失败时由调用方回退到浏览器打开。 */
  const resolveLink = async (
    url: string,
  ): Promise<{
    url: string;
    invitation: { roomId: string; inviterId: string } | null;
    songId?: string;
  }> => {
    if (!isTogetherShortLink(url)) throw new Error("invalid-input");
    const token = new CancelToken();
    let current = url;
    try {
      for (let hop = 0; hop < LINK_RESOLVE_MAX_HOPS; hop++) {
        const next = await readRedirect(current, token);
        if (!next) break;
        current = next;
        const invitation = parseTogetherLink(current);
        if (invitation || !isTogetherShortLink(current)) break;
      }
    } catch {
      /* 未解析到房间时保留原链接，由用户决定是否用浏览器打开 */
    }
    const invitation = parseTogetherLink(current);
    const songId = parseTogetherSongId(current);
    return { url: current, invitation, ...(songId ? { songId } : {}) };
  };

  const pending = new Set<string>();
  /** 同一操作并发时直接拒绝，写请求不排队重放。 */
  const guard = async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    if (pending.has(key)) throw new Error("rate-limited");
    pending.add(key);
    try {
      return await run();
    } finally {
      pending.delete(key);
    }
  };

  const run = async (operation: string, body: Record<string, unknown>): Promise<unknown> => {
    switch (operation) {
      case "sync": {
        const state = asPlayback(body.playback);
        if (state) reportPlayback(state);
        deps.visible?.(body.visible === true);
        const rev = typeof body.rev === "number" ? body.rev : -1;
        // 待接受邀请随轮询下发，房间快照未变化时也要带上
        const inbox = deps.inbox?.() ?? [];
        const unread = deps.unread?.() ?? 0;
        return rev === revision
          ? ok({ rev, inbox, unread })
          : ok({ snapshot: latest, rev, inbox, unread });
      }
      case "connect":
        return ok(await guard(operation, () => service.connect()));
      case "stop":
        service.detach();
        return ok(null);
      case "create": {
        const peerId = body.peerId === undefined ? undefined : asPeer(body.peerId);
        if (body.peerId !== undefined && !peerId) return fail("invalid-input");
        const state = asPlayback(body.playback);
        if (state) reportPlayback(state);
        return ok(await guard(operation, () => service.create(peerId)));
      }
      case "invite": {
        const peerId = asPeer(body.peerId);
        if (!peerId) return fail("invalid-input");
        return ok(await guard(operation, () => service.invite(peerId)));
      }
      case "invitationLink":
        return ok(await guard(operation, () => service.invitationLink()));
      case "replace":
      case "takeOver":
      case "closeExternal": {
        const roomId = asRoom(body.roomId);
        if (!roomId) return fail("invalid-input");
        const run =
          operation === "replace"
            ? () => service.replace(roomId)
            : operation === "takeOver"
              ? () => service.takeOver(roomId)
              : () => service.closeExternal(roomId);
        return ok(await guard(operation, run));
      }
      case "joinLink": {
        const roomId = asRoom(body.roomId);
        const inviterId = asPeer(body.inviterId);
        if (!roomId || !inviterId) return fail("invalid-input");
        return ok(
          await guard(operation, () =>
            service.joinLink({ roomId, inviterId }, "third_party_invite"),
          ),
        );
      }
      case "accept": {
        const peerId = asPeer(body.peerId);
        const roomId = asRoom(body.roomId);
        const inviterId = asPeer(body.inviterId);
        if (!peerId || !roomId || !inviterId) return fail("invalid-input");
        return ok(
          await guard(operation, async () => {
            // 接受前重新核对会话里的原始邀请，过期或被替换的邀请不接受
            const inbox = await loadInbox();
            const matched = inbox.find(
              (item) =>
                item.peerId === peerId &&
                item.invitation.roomId === roomId &&
                item.invitation.inviterId === inviterId,
            );
            if (!matched) throw new Error("invitation-expired");
            return service.joinLink({ roomId, inviterId }, "inbox_invite");
          }),
        );
      }
      case "inbox":
        return ok(await guard(operation, loadInbox));
      case "previewInvite": {
        const roomId = asRoom(body.roomId);
        const inviterId = asPeer(body.inviterId);
        if (!roomId || !inviterId) return fail("invalid-input");
        const songId = body.songId === undefined ? undefined : asPeer(body.songId);
        if (body.songId !== undefined && !songId) return fail("invalid-input");
        return ok(await guard(operation, () => previewInvite({ roomId, inviterId }, songId)));
      }
      case "resolveLink": {
        const url = body.url;
        if (typeof url !== "string" || url.length > 4096 || !isTogetherShortLink(url))
          return fail("invalid-input");
        return ok(await guard(operation, () => resolveLink(url)));
      }
      case "leave":
        return ok(await guard(operation, () => service.leave()));
      case "control": {
        const input = asControl(body);
        if (!input) return fail("invalid-input");
        return ok(await guard(operation, () => service.control(input)));
      }
      case "play": {
        const songIds = asSongIds(body.songIds);
        const startIndex = body.startIndex;
        if (
          !songIds ||
          typeof startIndex !== "number" ||
          !Number.isInteger(startIndex) ||
          startIndex < 0 ||
          startIndex >= songIds.length
        )
          return fail("invalid-input");
        return ok(await guard(operation, () => service.play(songIds, startIndex)));
      }
      case "editQueue": {
        const input = asQueueEdit(body);
        if (!input) return fail("invalid-input");
        return ok(await guard(operation, () => service.editQueue(input)));
      }
      case "setHeartRecommendation": {
        if (typeof body.enabled !== "boolean") return fail("invalid-input");
        return ok(
          await guard(operation, () => service.setHeartRecommendation(body.enabled as boolean)),
        );
      }
      case "ended": {
        const roomId = asRoom(body.roomId);
        const songId = asPeer(body.songId);
        const commandSeq = body.commandSeq;
        const state = asPlayback(body.playback);
        if (
          !roomId ||
          !songId ||
          typeof commandSeq !== "number" ||
          !Number.isSafeInteger(commandSeq) ||
          commandSeq < 0 ||
          !state
        )
          return fail("invalid-input");
        reportPlayback(state);
        service.notifyEnded({ roomId, songId, commandSeq });
        return ok(null);
      }
      case "historyCandidates": {
        const songIds = asSongIds(body.songIds, true);
        if (!songIds) return fail("invalid-input");
        service.setHistoryCandidates(songIds);
        return ok(null);
      }
      case "recommendations":
        return ok(await guard(operation, () => service.recommendations()));
      case "add": {
        const songId = asPeer(body.songId);
        if (!songId) return fail("invalid-input");
        return ok(await guard(operation, () => service.add(songId)));
      }
      case "addMany": {
        const songIds = asSongIds(body.songIds);
        if (!songIds) return fail("invalid-input");
        return ok(await guard(operation, () => service.addMany(songIds)));
      }
      case "friends": {
        const kind = body.kind;
        const offset = body.offset;
        if (
          (kind !== "following" && kind !== "followers") ||
          typeof offset !== "number" ||
          !Number.isInteger(offset) ||
          offset < 0 ||
          offset > 400 ||
          offset % 100
        )
          return fail("invalid-input");
        return ok(await guard(`${operation}:${kind}`, () => service.friends(kind, offset)));
      }
      default:
        return fail("invalid-input");
    }
  };

  return {
    handle: async (operation, body) => {
      syncToken();
      if (!enabled()) {
        // 开关关闭即离开并释放房间；渲染层收到 disabled 后同步收尾
        if (service.snapshot().playbackOwned) await service.leave().catch(() => {});
        service.stop();
        return fail("disabled");
      }
      try {
        return await run(operation, isRecord(body) ? body : {});
      } catch (error) {
        return fail(error instanceof Error ? error.message : "offline");
      }
    },
  };
};
