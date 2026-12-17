/** 一起听接口的统一返回：失败只给错误码，原始响应不进入渲染层。 */
export type TogetherResult<T> = { ok: true; data: T } | { ok: false; error: string };

export interface TogetherInvitation {
  roomId: string;
  inviterId: string;
}

/** 剪贴板或粘贴文本里识别出的一起听分享。 */
export interface TogetherClipboardInvite {
  url: string;
  /** 文本带有本应用分享标记，仅用于识别来源，不作为鉴权依据 */
  marked: boolean;
  invitation: TogetherInvitation | null;
  songId?: string;
}

export interface TogetherInvitePreview {
  inviter: { id: string; name: string; avatar?: string };
  song?: TogetherSong;
  joinable?: boolean;
  hint?: string;
}

/** 会话列表里待接受的一起听邀请（仅读取最新一条消息，无已读副作用）。 */
export interface TogetherInboxInvite {
  peerId: string;
  peerName: string;
  peerAvatar?: string;
  invitation: TogetherInvitation;
  time: number;
}

export interface TogetherSong {
  id: string;
  name: string;
  artists: string;
  durationMs: number;
  cover?: string;
}

export interface TogetherFriendPage {
  items: { id: string; name: string; mutual: boolean }[];
  more: boolean;
}

export interface TogetherSnapshot {
  /** 已核验的房主，用于区分房主专用 UI；缺失时不推断权限 */
  creatorId?: string;
  /** 本机已接管该房间的播放；未接管时只读显示 */
  playbackOwned?: boolean;
  commandSeq?: number;
  playbackRevision?: number;
  /** 本曲已结束，等待服务器下一首；不能重新加载旧曲 */
  awaitingNext?: boolean;
  playMode?: "ORDER_LOOP" | "RANDOM" | "SINGLE_LOOP";
  /** 来自服务端 openHeartRcmd 或列表标记；会员权限仍由实际请求确认 */
  recommendationMode?: "heart";
  recommendations?: TogetherSong[];
  connected: boolean;
  status: "alone" | "waiting" | "togetherOwner" | "together" | "timeout";
  roomId: string;
  members: { id: string; name: string; avatar?: string }[];
  /** 服务端累计的有效一起听时长，缺失时不以本地墙钟代替 */
  effectiveDurationMs?: number;
  songs: TogetherSong[];
  songId: string;
  playing: boolean;
  progressMs: number;
  updatedAt: number;
  error?: string;
}

export type TogetherControl =
  | { action: "pause" | "resume" | "next" | "previous" }
  | { action: "seek"; positionMs: number }
  | { action: "goto"; songId: string };

export type TogetherQueueEdit =
  | { action: "clear" }
  | { action: "remove"; songId: string }
  | { action: "move"; songId: string; beforeId?: string };

export interface TogetherPlaybackEnd {
  roomId: string;
  songId: string;
  commandSeq: number;
}

/** 渲染层上报的本机实际播放状态，供心跳与续播判定使用。 */
export interface TogetherPlaybackState {
  songId: string;
  playing: boolean;
  progressMs: number;
  ready: boolean;
  finished: boolean;
}
