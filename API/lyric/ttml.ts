/**
 * AMLL TTML 数据源纯逻辑：官方 API（按平台 ID 查询 + 按歌名搜索兜底）与自定义镜像 URL 构造。
 */

import { isValidTtmlLyric } from "../../shared/utils/lyric";

export const AMLL_OFFICIAL_API = "https://api.amll.dev/v1/lyrics";
export const LEGACY_AMLL_MIRROR = "https://amlldb.bikonoo.com/%p/%s.ttml";
/** 缓存键版本前缀：隔离旧镜像超时写入 SQLite 的 72h 负缓存 */
export const TTML_CACHE_KEY_PREFIX = "v2_";
export const TTML_SEARCH_CACHE_PLATFORM = `${TTML_CACHE_KEY_PREFIX}search`;

const OFFICIAL_SEARCH_PAGE_SIZE = "50";

/** 官方 API 搜索候选（extra 为库内条目 ID，用于二次 get 拉取正文） */
export interface TtmlSearchCandidate {
  name: string;
  artist: string;
  album?: string;
  extra: string;
}

type OfficialRequestJson = (url: string) => Promise<unknown>;

/** 在途请求去重表，settle 后移除，避免并发预载重复打官方接口触发限流 */
const officialInflight = new Map<string, Promise<unknown>>();

/**
 * 校验镜像 URL 是否为公网 http(s) 且包含 %s 占位符
 * @param raw - 待校验模板字符串
 * @param isPrivateHost - 私网 host 判定函数
 * @returns 是否可作为自定义镜像使用
 */
const isValidMirrorTemplate = (raw: string, isPrivateHost: (host: string) => boolean): boolean => {
  if (!raw || !raw.includes("%s")) return false;
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      !isPrivateHost(parsed.hostname)
    );
  } catch {
    return false;
  }
};

/**
 * 解析 AMLL 镜像模板；返回空字符串表示使用官方 API。
 * 旧默认镜像视为默认配置迁移到官方 API，用户自定义镜像保持不变。
 * @param server - 用户配置的服务地址
 * @param defaultTemplate - 环境变量等指定的默认镜像模板
 * @param isPrivateHost - 私网 host 判定函数
 * @returns 合法镜像模板或空字符串（官方源）
 */
export const resolveTtmlMirrorTemplate = (
  server: unknown,
  defaultTemplate: string,
  isPrivateHost: (host: string) => boolean,
): string => {
  const raw = typeof server === "string" && server.trim() ? server.trim() : defaultTemplate.trim();
  if (!raw || raw === LEGACY_AMLL_MIRROR) return "";
  if (isValidMirrorTemplate(raw, isPrivateHost)) return raw;
  return isValidMirrorTemplate(defaultTemplate.trim(), isPrivateHost) ? defaultTemplate.trim() : "";
};

/**
 * 生成 TTML 持久缓存的平台键（带版本前缀隔离旧负缓存）
 * @param platform - 播放平台标识
 * @returns 缓存用平台键
 */
export const ttmlCachePlatformKey = (platform: string): string =>
  `${TTML_CACHE_KEY_PREFIX}${platform}`;

/**
 * 构造官方按平台 ID 查询路径；仅 netease / qqmusic 支持官方平台 ID 索引
 * @param platform - 播放平台标识
 * @param id - 平台歌曲 ID
 * @returns get 查询路径或 null
 */
export const buildOfficialTtmlGetPath = (platform: string, id: string): string | null => {
  const queryKey =
    platform === "netease" ? "ncmMusicId" : platform === "qqmusic" ? "qqMusicId" : null;
  if (!queryKey) return null;
  return `get?${queryKey}=${encodeURIComponent(id)}`;
};

/**
 * 用镜像模板拼接 TTML 地址（%p 平台目录必填替换、%s 歌曲 ID 必填替换）
 * @param template - 已校验的镜像模板
 * @param platform - 播放平台标识
 * @param id - 平台歌曲 ID
 * @returns 完整请求 URL
 */
export const buildMirrorTtmlUrl = (template: string, platform: string, id: string): string => {
  const platformPath = platform === "netease" ? "ncm-lyrics" : "qq-lyrics";
  return template.replace(/%p/g, platformPath).replace(/%s/g, encodeURIComponent(id));
};

/**
 * 从官方响应体提取 TTML 正文
 * @param body - 官方接口 JSON 根对象
 * @returns 合法 TTML 文本或 null
 */
export const extractOfficialTtmlLyrics = (body: unknown): string | null => {
  const data = (body as { data?: { lyrics?: unknown } } | null)?.data;
  const lyrics = data && typeof data.lyrics === "string" ? data.lyrics : null;
  return lyrics && isValidTtmlLyric(lyrics) ? lyrics : null;
};

/**
 * 构造官方按歌名搜索路径（歌手不参与远端过滤，避免多歌手串导致漏召回）
 * @param title - 歌曲标题
 * @returns search 查询路径
 */
export const buildOfficialTtmlSearchPath = (title: string): string =>
  `search?${new URLSearchParams({ musicName: title, pageSize: OFFICIAL_SEARCH_PAGE_SIZE }).toString()}`;

/**
 * 提取官方搜索列表 items
 * @param body - 官方接口 JSON 根对象
 * @returns items 数组（非数组时为空数组）
 */
export const extractOfficialTtmlSearchItems = (body: unknown): unknown[] => {
  const items = (body as { data?: { items?: unknown } } | null)?.data?.items;
  return Array.isArray(items) ? items : [];
};

/**
 * 将官方搜索条目展开为本地打分候选（同一曲目的多个歌名别名各成一条候选）
 * @param items - 官方搜索 items
 * @returns 供 pickBestCandidate 消费的候选列表
 */
export const buildTtmlSearchCandidates = (items: unknown[]): TtmlSearchCandidate[] => {
  const candidates: TtmlSearchCandidate[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as {
      id?: unknown;
      musicNames?: unknown;
      artistNames?: unknown;
      albumNames?: unknown;
    };
    if (item.id === undefined || item.id === null || !Array.isArray(item.musicNames)) continue;
    const artists = Array.isArray(item.artistNames) ? item.artistNames : [];
    const albumNames = Array.isArray(item.albumNames) ? item.albumNames : [];
    const artist = artists.filter((a): a is string => typeof a === "string").join("&");
    const album = typeof albumNames[0] === "string" ? albumNames[0] : undefined;
    for (const name of item.musicNames) {
      if (typeof name === "string" && name.trim()) {
        candidates.push({ name, artist, album, extra: String(item.id) });
      }
    }
  }
  return candidates;
};

/**
 * 请求官方 AMLL API（同路径在途并发合并为一个 Promise），返回 JSON 根对象
 * @param requestJson - 底层 JSON 请求函数（非 200 需 reject 且错误对象带 statusCode）
 * @param pathQuery - 接口相对路径与查询串（不含前导斜杠）
 * @returns 官方响应 JSON 根对象
 */
export const requestOfficialTtml = (
  requestJson: OfficialRequestJson,
  pathQuery: string,
): Promise<unknown> => {
  const url = `${AMLL_OFFICIAL_API}/${pathQuery}`;
  const existing = officialInflight.get(url);
  if (existing) return existing;
  const pending = Promise.resolve()
    .then(() => requestJson(url))
    .finally(() => {
      officialInflight.delete(url);
    });
  officialInflight.set(url, pending);
  return pending;
};
