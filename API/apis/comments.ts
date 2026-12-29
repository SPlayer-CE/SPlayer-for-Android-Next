import type { MusicCommentItem, MusicCommentPage } from "@shared/types/comment";

interface QQMusicComment {
  Avatar?: string;
  CmId?: string;
  Content?: string;
  EncryptUin?: string;
  Location?: string;
  Nick?: string;
  Pic?: string;
  PraiseNum?: number;
  PubTime?: number;
  ReplyCnt?: number;
  RepliedComments?: QQMusicComment[];
  SubComments?: QQMusicComment[];
}

export interface QQMusicCommentBody {
  comments?: QQMusicComment[];
  total?: number;
  hasMore?: boolean;
  nextCursor?: string;
}

interface KugouCommentImage {
  url?: string;
}

interface KugouComment {
  id?: string | number;
  content?: string;
  addtime?: string;
  user_id?: string | number;
  user_name?: string;
  user_pic?: string;
  location?: string;
  reply_num?: number;
  like?: {
    count?: number;
  };
  images?: KugouCommentImage[];
}

export interface KugouCommentBody {
  count?: number;
  current_page?: number;
  list?: KugouComment[];
  data?: {
    count?: number;
    current_page?: number;
    list?: KugouComment[];
  };
}

const toStringId = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  return "";
};

const optionalString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text || undefined;
};

/**
 * 转换 QM 评论及其引用内容
 * @param raw - 平台返回的单条评论
 * @returns 统一评论数据，缺少标识或有效内容时返回 null
 */
export const normalizeQQMusicComment = (raw: QQMusicComment): MusicCommentItem | null => {
  const id = optionalString(raw.CmId);
  const text = optionalString(raw.Content);
  if (!id || !text) return null;
  const rawReplies = raw.RepliedComments?.length ? raw.RepliedComments : raw.SubComments;
  const reply = (rawReplies ?? [])
    .map((item) => normalizeQQMusicComment(item))
    .filter((item): item is MusicCommentItem => item !== null);
  const item: MusicCommentItem = {
    id,
    userName: optionalString(raw.Nick) ?? "",
    text,
  };
  const userId = optionalString(raw.EncryptUin);
  if (userId) item.userId = userId;
  const avatar = optionalString(raw.Avatar)?.replace(/^http:/, "https:");
  if (avatar) item.avatar = avatar;
  if (typeof raw.PubTime === "number") item.time = raw.PubTime * 1000;
  const location = optionalString(raw.Location);
  if (location) item.location = location;
  if (typeof raw.PraiseNum === "number") item.likedCount = raw.PraiseNum;
  if (typeof raw.ReplyCnt === "number") item.replyTotal = raw.ReplyCnt;
  const image = optionalString(raw.Pic)?.replace(/^http:/, "https:");
  if (image) item.images = [image];
  if (reply.length) item.reply = reply;
  return item;
};

/**
 * 转换 QM 评论分页
 * @param body - QM 评论接口响应
 * @param page - 请求页码，从 1 开始
 * @param limit - 每页条数
 * @returns 统一评论分页数据
 */
export const normalizeQQMusicCommentPage = (
  body: QQMusicCommentBody,
  page: number,
  limit: number,
): MusicCommentPage => {
  const rawList = body.comments ?? [];
  const list = rawList
    .map((item) => normalizeQQMusicComment(item))
    .filter((item): item is MusicCommentItem => item !== null);
  const total = body.total ?? list.length;
  const hasMore =
    typeof body.hasMore === "boolean"
      ? body.hasMore
      : rawList.length >= limit && page * limit < total;
  return {
    list,
    total,
    page,
    limit,
    ...(hasMore && body.nextCursor ? { nextCursor: body.nextCursor } : {}),
  };
};

const parseKugouAddTime = (rawTime: string): number | undefined => {
  const normalized = rawTime.trim().replace(/\//g, "-").replace(" ", "T");
  if (!normalized) return undefined;
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
  const timestamp = Date.parse(hasTimezone ? normalized : `${normalized}+08:00`);
  return Number.isFinite(timestamp) ? timestamp : undefined;
};

/**
 * 转换 KG 评论及其附带图片
 * @param raw - 平台返回的单条评论
 * @returns 统一评论数据，缺少标识或有效内容时返回 null
 */
export const normalizeKugouComment = (raw: KugouComment): MusicCommentItem | null => {
  const id = toStringId(raw.id);
  const text = optionalString(raw.content);
  if (!id || !text) return null;

  const item: MusicCommentItem = {
    id,
    userName: optionalString(raw.user_name) ?? "",
    text,
  };
  const userId = toStringId(raw.user_id);
  if (userId) item.userId = userId;
  const avatar = optionalString(raw.user_pic)?.replace(/^http:\/\//i, "https://");
  if (avatar) item.avatar = avatar;
  const time = optionalString(raw.addtime);
  if (time) {
    const timestamp = parseKugouAddTime(time);
    if (timestamp !== undefined) item.time = timestamp;
  }
  const location = optionalString(raw.location);
  if (location) item.location = location;
  if (typeof raw.like?.count === "number") item.likedCount = raw.like.count;
  if (typeof raw.reply_num === "number") item.replyTotal = raw.reply_num;
  const images = (raw.images ?? [])
    .map((image) => optionalString(image.url)?.replace(/^http:\/\//i, "https://"))
    .filter((image): image is string => Boolean(image));
  if (images.length) item.images = images;
  return item;
};

/**
 * 转换 KG 评论分页
 * @param body - KG 评论接口响应
 * @param page - 请求页码，从 1 开始
 * @param limit - 每页条数
 * @returns 统一评论分页数据
 */
export const normalizeKugouCommentPage = (
  body: KugouCommentBody,
  page: number,
  limit: number,
): MusicCommentPage => {
  const data = body.data ?? body;
  const rawList = data.list ?? [];
  const list = rawList
    .map((item) => normalizeKugouComment(item))
    .filter((item): item is MusicCommentItem => item !== null);
  const currentPage = data.current_page ?? page;
  const total = data.count ?? list.length;
  return {
    list,
    total,
    page: currentPage,
    limit,
  };
};
