import type { TogetherResult } from "./together";

/** 私信接口的统一返回：失败只给错误码，原始响应不进入渲染层。 */
export type SocialResult<T> = TogetherResult<T>;

export interface SocialContent {
  kind: "text" | "invite" | "card" | "unsupported";
  text: string;
  invite?: { roomId: string; inviterId: string };
  card?: {
    type:
      | "song"
      | "album"
      | "artist"
      | "playlist"
      | "program"
      | "mv"
      | "topic"
      | "user"
      | "radio"
      | "image"
      | "general";
    id?: string;
    title: string;
    subtitle?: string;
    cover?: string;
    width?: number;
    height?: number;
    url?: string;
  };
}

export interface SocialConversation {
  peerId: string;
  name: string;
  avatar: string;
  preview: string;
  updatedAt: number;
  unread: number;
  content?: SocialContent;
  /** 最新一条消息是否由对方发出 */
  incoming?: boolean;
}

export interface SocialMessage extends SocialContent {
  id: string;
  peerId: string;
  senderId: string;
  senderName?: string;
  senderAvatar?: string;
  time: number;
  delivery: "sent" | "sending" | "failed" | "unknown";
  clientId?: string;
}

export interface SocialPage<T> {
  items: T[];
  more: boolean;
  cursor: number;
}

export interface SocialSnapshot {
  accountId: string;
  conversations: SocialConversation[];
  messages: Record<string, SocialMessage[]>;
  readTimes: Record<string, number>;
  status: "online" | "offline" | "auth-required";
  error?: string;
  updatedAt: number;
}

export interface SocialSendInput {
  peerId: string;
  text: string;
  clientId: string;
}
