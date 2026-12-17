import type { TogetherInboxInvite, TogetherSong } from "../../shared/types/together";

/** 邀请有效期：与官方客户端一致，超过十分钟的邀请不再接受 */
export const INVITE_TTL_MS = 10 * 60 * 1000;

/**
 * 房间与歌曲响应的手写校验。
 * 嵌入式运行时为 Node 12，不引入额外校验库；服务端 schema 变化与用户输入错误统一报 invalid-room-response。
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 服务端 ID 可能是字符串或数字，统一转成字符串 */
const toId = (value: unknown): string | undefined => {
  if (typeof value === "string") return /^[1-9]\d{0,19}$/.test(value) ? value : undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  return undefined;
};

const toFinite = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : undefined;

const toCount = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

const toText = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.length <= max ? value : undefined;

const toIdList = (value: unknown, max: number): string[] | undefined => {
  if (!Array.isArray(value) || value.length > max) return undefined;
  const result: string[] = [];
  for (const item of value) {
    const id = toId(item);
    if (id === undefined) return undefined;
    result.push(id);
  }
  return result;
};

export interface RoomMember {
  userId: string;
  nickname?: string;
  avatarUrl?: string;
}

export interface RoomInfo {
  roomId: string;
  creatorId: string;
  openHeartRcmd?: boolean;
  effectiveDurationMs?: number;
  roomUsers: RoomMember[];
}

export interface RoomCommand {
  targetSongId: string;
  commandType: "PLAY" | "PAUSE" | "PROGRESS" | "NEXT" | "PREVIOUS" | "GOTO";
  playStatus: "PLAY" | "PAUSE";
  progress: number;
  clientSeq: number;
  serverSeq: number;
}

export interface RoomVersion {
  userId: string | number;
  version: number;
  outerId?: string | null;
}

export interface RoomPlaylist {
  displayList: { result: string[]; rcmdSongIds: string[] };
  randomList: string[];
  version: RoomVersion[];
  playMode: "ORDER_LOOP" | "RANDOM" | "SINGLE_LOOP";
  listMode?: "heart";
}

export const parseRoomInfo = (value: unknown): RoomInfo => {
  if (!isRecord(value)) throw new Error("invalid-room-response");
  const roomId = value.roomId;
  const creatorId = toId(value.creatorId);
  if (typeof roomId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(roomId) || !creatorId)
    throw new Error("invalid-room-response");
  if (!Array.isArray(value.roomUsers) || value.roomUsers.length > 10)
    throw new Error("invalid-room-response");
  const roomUsers: RoomMember[] = [];
  for (const item of value.roomUsers) {
    if (!isRecord(item)) throw new Error("invalid-room-response");
    const userId = toId(item.userId);
    if (!userId) throw new Error("invalid-room-response");
    roomUsers.push({
      userId,
      nickname: toText(item.nickname, 500),
      avatarUrl: toText(item.avatarUrl, 2048),
    });
  }
  return {
    roomId,
    creatorId,
    openHeartRcmd: typeof value.openHeartRcmd === "boolean" ? value.openHeartRcmd : undefined,
    effectiveDurationMs: toFinite(value.effectiveDurationMs, 0, Number.MAX_SAFE_INTEGER),
    roomUsers,
  };
};

export const parseRoomStatus = (
  body: Record<string, unknown>,
): { inRoom: boolean; info: RoomInfo | null } => {
  const data = isRecord(body.data) ? body.data : undefined;
  if (!data || typeof data.inRoom !== "boolean") throw new Error("invalid-room-response");
  if (!data.inRoom) return { inRoom: false, info: null };
  if (data.roomInfo === undefined || data.roomInfo === null) return { inRoom: true, info: null };
  return { inRoom: true, info: parseRoomInfo(data.roomInfo) };
};

const parseRoomCommand = (value: unknown): RoomCommand | null => {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) throw new Error("invalid-room-response");
  const targetSongId = toId(value.targetSongId);
  const progress = toFinite(value.progress, 0, 86400000);
  const clientSeq = toCount(value.clientSeq);
  const serverSeq = toCount(value.serverSeq);
  const commandType = value.commandType;
  const playStatus = value.playStatus;
  if (
    !targetSongId ||
    progress === undefined ||
    clientSeq === undefined ||
    serverSeq === undefined ||
    (commandType !== "PLAY" &&
      commandType !== "PAUSE" &&
      commandType !== "PROGRESS" &&
      commandType !== "NEXT" &&
      commandType !== "PREVIOUS" &&
      commandType !== "GOTO") ||
    (playStatus !== "PLAY" && playStatus !== "PAUSE")
  )
    throw new Error("invalid-room-response");
  return { targetSongId, commandType, playStatus, progress, clientSeq, serverSeq };
};

/** 列表为空（新建房间或服务端返回 null）规范化为空队列；原始 listMode 另由调用方读取。 */
export const parseRoomPlaylist = (
  body: Record<string, unknown>,
): { playlist: RoomPlaylist; rawListMode: string | null; playCommand: RoomCommand | null } => {
  const data = isRecord(body.data) ? body.data : undefined;
  if (!data) throw new Error("invalid-room-response");
  const playCommand = parseRoomCommand(data.playCommand);
  const raw = isRecord(data.playlist) ? data.playlist : null;
  if (!raw) {
    return {
      playlist: {
        displayList: { result: [], rcmdSongIds: [] },
        randomList: [],
        version: [],
        playMode: "ORDER_LOOP",
      },
      rawListMode: null,
      playCommand,
    };
  }
  const display = isRecord(raw.displayList) ? raw.displayList : undefined;
  const result = display ? toIdList(display.result, 500) : undefined;
  if (!display || !result) throw new Error("invalid-room-response");
  const rcmdSongIds = display.rcmdSongIds === undefined ? [] : toIdList(display.rcmdSongIds, 100);
  if (!rcmdSongIds) throw new Error("invalid-room-response");
  const randomRaw = isRecord(raw.randomList) ? raw.randomList : null;
  const randomList = randomRaw ? toIdList(randomRaw.result, 500) : [];
  if (!randomList) throw new Error("invalid-room-response");
  if (!Array.isArray(raw.version) || raw.version.length > 10)
    throw new Error("invalid-room-response");
  const version: RoomVersion[] = [];
  for (const item of raw.version) {
    if (!isRecord(item)) throw new Error("invalid-room-response");
    const userId = toId(item.userId);
    const number = toCount(item.version);
    if (!userId || number === undefined) throw new Error("invalid-room-response");
    version.push({
      userId,
      version: number,
      outerId: typeof item.outerId === "string" && item.outerId.length <= 128 ? item.outerId : null,
    });
  }
  const playMode = raw.playMode;
  if (playMode !== "ORDER_LOOP" && playMode !== "RANDOM" && playMode !== "SINGLE_LOOP")
    throw new Error("invalid-room-response");
  return {
    playlist: {
      displayList: { result, rcmdSongIds },
      randomList,
      version,
      playMode,
      listMode: raw.listMode === "heart" ? "heart" : undefined,
    },
    rawListMode: typeof raw.listMode === "string" ? raw.listMode : null,
    playCommand,
  };
};

const parseSong = (value: unknown): TogetherSong | undefined => {
  if (!isRecord(value)) return undefined;
  const id = toId(value.id);
  const name = toText(value.name, 500);
  const durationMs = toFinite(value.dt, 0, 86400000);
  if (!id || name === undefined || durationMs === undefined) return undefined;
  if (!Array.isArray(value.ar) || value.ar.length > 20) return undefined;
  const artists: string[] = [];
  for (const artist of value.ar) {
    if (!isRecord(artist)) return undefined;
    const artistName = toText(artist.name, 100);
    if (artistName === undefined) return undefined;
    artists.push(artistName);
  }
  const album = isRecord(value.al) ? value.al : undefined;
  let cover: string | undefined;
  if (album && typeof album.picUrl === "string" && album.picUrl.length <= 2000) {
    try {
      cover = new URL(album.picUrl).href;
    } catch {
      cover = undefined;
    }
  }
  return { id, name, artists: artists.join(" / "), durationMs, ...(cover ? { cover } : {}) };
};

/** 官方歌曲详情只保留房间展示与播放器所需的轻量元数据。 */
export const decodeRoomSongs = (body: Record<string, unknown>): TogetherSong[] => {
  if (!Array.isArray(body.songs) || body.songs.length > 600) return [];
  const result: TogetherSong[] = [];
  for (const value of body.songs) {
    const song = parseSong(value);
    if (song) result.push(song);
  }
  return result;
};

/** 每日推荐仅保留候选所需字段，不把完整歌曲响应透传给渲染层。 */
export const decodeRecommendations = (body: Record<string, unknown>): TogetherSong[] => {
  const data = isRecord(body.data) ? body.data : undefined;
  if (!data || !Array.isArray(data.dailySongs)) return [];
  const result = new Map<string, TogetherSong>();
  for (const value of data.dailySongs.slice(0, 100)) {
    const song = parseSong(value);
    if (song) result.set(song.id, song);
  }
  return [...result.values()];
};

/** 写请求只接受明确的 result，HTTP 200 本身不能证明操作成功。 */
export const requireRoomResult = (body: Record<string, unknown>): void => {
  const data = isRecord(body.data) ? body.data : undefined;
  if (!data || data.result !== true) throw new Error("room-operation-failed");
};

/**
 * 从 type 23 通用卡片的 nativeUrl 里提取房间标识。
 * 只接受 orpheus://open?url1=orpheus://nm/play/listentogether 形态，原始 URL 不进入渲染层。
 */
const decodeInviteUrl = (nativeUrl: string): { roomId: string; inviterId: string } | undefined => {
  try {
    const outer = new URL(nativeUrl);
    if (
      outer.protocol !== "orpheus:" ||
      outer.hostname !== "open" ||
      outer.username ||
      outer.password
    )
      return undefined;
    if (outer.searchParams.getAll("url1").length !== 1) return undefined;
    const inner = new URL(outer.searchParams.get("url1") || "");
    if (
      inner.protocol !== "orpheus:" ||
      inner.hostname !== "nm" ||
      inner.pathname.toLowerCase() !== "/play/listentogether" ||
      inner.username ||
      inner.password
    )
      return undefined;
    const roomId = inner.searchParams.get("roomId") || "";
    const inviterId = inner.searchParams.get("inviterId") || "";
    if (
      inner.searchParams.getAll("roomId").length !== 1 ||
      inner.searchParams.getAll("inviterId").length !== 1 ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(roomId) ||
      !/^[1-9]\d{0,19}$/.test(inviterId)
    )
      return undefined;
    return { roomId, inviterId };
  } catch {
    return undefined;
  }
};

/** 邀请在会话与消息间的稳定标识：同一房间同一时间的邀请只算一次。 */
export const inviteKey = (peerId: string, roomId: string, time: number): string =>
  `${peerId}:${roomId}:${time}`;

export const decodeInviteMessage = (
  raw: string,
): { roomId: string; inviterId: string } | undefined => {
  if (raw.length > 16000) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value.type !== 23 || !isRecord(value.generalMsg)) return undefined;
  const nativeUrl = value.generalMsg.nativeUrl;
  if (typeof nativeUrl !== "string" || nativeUrl.length > 4096) return undefined;
  return decodeInviteUrl(nativeUrl);
};

const nativeUser = (
  value: unknown,
): { userId: string; nickname: string; avatarUrl: string } | undefined => {
  if (!isRecord(value)) return undefined;
  const userId = toId(value.userId);
  if (!userId) return undefined;
  return {
    userId,
    nickname: typeof value.nickname === "string" ? value.nickname.slice(0, 100) : "",
    avatarUrl: typeof value.avatarUrl === "string" ? value.avatarUrl.slice(0, 2048) : "",
  };
};

/**
 * 会话列表里的待接受邀请：只读每段会话的最新一条消息，不拉历史（避免隐式已读）。
 * @param body - /api/msg/private/users 的响应
 * @param accountId - 当前账号 ID
 * @param minTime - 只接受该时间之后的邀请（毫秒）
 */
export const decodeInboxInvites = (
  body: Record<string, unknown>,
  accountId: string,
  minTime: number,
): TogetherInboxInvite[] => {
  if (!Array.isArray(body.msgs)) return [];
  const result: TogetherInboxInvite[] = [];
  for (const row of body.msgs.slice(0, 30)) {
    if (!isRecord(row)) continue;
    const from = nativeUser(row.fromUser);
    const to = nativeUser(row.toUser);
    const lastMsg = typeof row.lastMsg === "string" ? row.lastMsg : "";
    const lastMsgTime = toCount(row.lastMsgTime);
    if (!from || !to || lastMsgTime === undefined || lastMsgTime < minTime) continue;
    // 自己发出的邀请不会出现在待接受列表
    if (from.userId === accountId) continue;
    const invitation = decodeInviteMessage(lastMsg);
    if (!invitation || invitation.inviterId !== from.userId) continue;
    result.push({
      peerId: from.userId,
      peerName: from.nickname || from.userId,
      ...(from.avatarUrl ? { peerAvatar: from.avatarUrl } : {}),
      invitation,
      time: lastMsgTime,
    });
  }
  return result;
};
