import type {
  SocialContent,
  SocialConversation,
  SocialMessage,
  SocialPage,
} from "../../shared/types/social";
import { decodeInviteMessage } from "../together/codec";

/**
 * 私信响应的手写校验与解码。
 * 原始卡片内容不进入渲染层：只保留可读字段与受限链接。
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nativeId = (value: unknown): string | undefined => {
  if (typeof value === "string") return /^\d{1,20}$/.test(value) ? value : undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return undefined;
};

const toText = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.length <= max ? value : undefined;

const nativeUser = (
  value: unknown,
): { userId: string; nickname: string; avatarUrl: string } | undefined => {
  if (!isRecord(value)) return undefined;
  const userId = nativeId(value.userId);
  if (!userId) return undefined;
  return {
    userId,
    nickname: typeof value.nickname === "string" ? value.nickname.slice(0, 500) : "",
    avatarUrl: typeof value.avatarUrl === "string" ? value.avatarUrl.slice(0, 2048) : "",
  };
};

/** 卡片只接受可点击的 HTTPS 链接，协议命令由邀请解码器单独处理。 */
const cardUrl = (value: unknown): string | undefined => {
  if (typeof value !== "string" || value.length > 4096) return undefined;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port)
      return undefined;
    if (url.hostname === "localhost" || /^[\d.:]+$/.test(url.hostname)) return undefined;
    url.protocol = "https:";
    return url.href;
  } catch {
    return undefined;
  }
};

/** 与官方消息枚举一致：type → 卡片类型与字段名 */
const CARD_TYPES: Record<number, [NonNullable<SocialContent["card"]>["type"], string]> = {
  1: ["song", "song"],
  14: ["song", "song"],
  2: ["album", "album"],
  3: ["artist", "artist"],
  4: ["playlist", "playlist"],
  5: ["program", "program"],
  7: ["mv", "mv"],
  8: ["topic", "topic"],
  10: ["user", "user"],
  13: ["radio", "djRadio"],
  16: ["image", "picInfo"],
  23: ["general", "generalMsg"],
};

const RESOURCE_PATHS: Partial<Record<NonNullable<SocialContent["card"]>["type"], string>> = {
  song: "song",
  album: "album",
  artist: "artist",
  playlist: "playlist",
  program: "program",
  mv: "mv",
  user: "user/home",
  radio: "djradio",
  topic: "topic",
};

const decodeCard = (value: Record<string, unknown>, msg?: string): SocialContent["card"] => {
  const mapping = CARD_TYPES[Number(value.type)];
  if (!mapping) return undefined;
  const [type, field] = mapping;
  const raw = value[field];
  if (!isRecord(raw)) return undefined;
  const text = (input: unknown): string | undefined => toText(input, 2000);
  const id = nativeId(raw.id ?? raw.userId);
  const title =
    text(raw.name ?? raw.title ?? raw.nickname ?? raw.inboxBriefContent) ||
    (type === "image" ? "" : text(msg));
  const album =
    isRecord(raw.album) || isRecord(raw.al)
      ? ((raw.album ?? raw.al) as Record<string, unknown>)
      : undefined;
  const cover = cardUrl(
    raw.picUrl ??
      raw.coverImgUrl ??
      raw.cover ??
      raw.avatarUrl ??
      (album ? album.picUrl : undefined),
  );
  if (!title && !cover) return undefined;
  const url =
    cardUrl(raw.webUrl) ||
    (id && RESOURCE_PATHS[type]
      ? `https://music.163.com/#/${RESOURCE_PATHS[type]}?id=${id}`
      : undefined);
  const width = typeof raw.width === "number" ? raw.width : undefined;
  const height = typeof raw.height === "number" ? raw.height : undefined;
  const size =
    type === "image" &&
    width !== undefined &&
    height !== undefined &&
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= 1 &&
    width <= 32768 &&
    height >= 1 &&
    height <= 32768
      ? { width, height }
      : {};
  return {
    type,
    ...(id ? { id } : {}),
    title: title || "",
    subtitle: text(raw.subTitle ?? raw.description),
    cover,
    url,
    ...size,
  };
};

/** 未验证的消息类型提供文本预览；邀请识别与接受能力分开。 */
export const decodeContent = (raw: string): SocialContent => {
  if (raw.length > 16000) return { kind: "unsupported", text: "message-too-large" };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { kind: "text", text: raw };
  }
  if (!isRecord(value) || typeof value.type !== "number")
    return { kind: "unsupported", text: "unsupported-message" };
  const msg = toText(value.msg, 16000);
  if (value.type === 23 && isRecord(value.generalMsg)) {
    const title = toText(value.generalMsg.title, 500);
    const invite = decodeInviteMessage(raw);
    if (invite) return { kind: "invite", text: title || "invite-message", invite };
  }
  const card = decodeCard(value, msg);
  if (card) return { kind: "card", text: msg || card.title || "image-message", card };
  return {
    kind: value.type === 6 ? "text" : "unsupported",
    text: msg || "unsupported-message",
  };
};

export const decodeConversations = (
  body: Record<string, unknown>,
  accountId: string,
  offset: number,
): SocialPage<SocialConversation> => {
  if (!Array.isArray(body.msgs)) throw new Error("invalid-response");
  const items: SocialConversation[] = [];
  for (const row of body.msgs.slice(0, 30)) {
    if (!isRecord(row)) continue;
    const from = nativeUser(row.fromUser);
    const to = nativeUser(row.toUser);
    const lastMsg = typeof row.lastMsg === "string" ? row.lastMsg : undefined;
    const lastMsgTime = typeof row.lastMsgTime === "number" ? row.lastMsgTime : undefined;
    if (!from || !to || lastMsg === undefined || lastMsgTime === undefined) continue;
    const peer = from.userId === accountId ? to : from;
    const content = decodeContent(lastMsg);
    items.push({
      peerId: peer.userId,
      name: peer.nickname,
      avatar: peer.avatarUrl,
      preview: content.text,
      updatedAt: lastMsgTime,
      unread:
        typeof row.newMsgCount === "number" &&
        Number.isSafeInteger(row.newMsgCount) &&
        row.newMsgCount >= 0
          ? row.newMsgCount
          : 0,
      content,
      incoming: from.userId !== accountId,
    });
  }
  return { items, more: body.more === true, cursor: offset + items.length };
};

export const decodeMessages = (
  body: Record<string, unknown>,
  peerId: string,
): SocialPage<SocialMessage> => {
  if (!Array.isArray(body.msgs)) throw new Error("invalid-response");
  const items: SocialMessage[] = [];
  for (const row of body.msgs.slice(0, 30)) {
    if (!isRecord(row)) continue;
    const id = nativeId(row.id);
    const from = nativeUser(row.fromUser);
    const msg = typeof row.msg === "string" ? row.msg : undefined;
    const time = typeof row.time === "number" ? row.time : undefined;
    if (!id || !from || msg === undefined || time === undefined) continue;
    items.push({
      id,
      peerId,
      senderId: from.userId,
      senderName: from.nickname,
      senderAvatar: from.avatarUrl,
      time,
      delivery: "sent",
      ...decodeContent(msg),
    });
  }
  items.sort((a, b) => a.time - b.time);
  return { items, more: body.more === true, cursor: items[0]?.time ?? 0 };
};
