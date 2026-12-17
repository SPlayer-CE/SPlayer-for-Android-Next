import type { ResourceNavigationTarget } from "./navigate";

/**
 * NCM 链接解析。
 *
 * 站内分享与消息卡片里的链接都走应用内详情页，不再跳外部浏览器。
 * 识别不了的链接返回 undefined，调用方再回退到浏览器。
 */

/** 应用内可跳转的 NCM 资源类型 */
export type NeteaseLinkTarget =
  | { kind: "song"; id: string }
  | { kind: "album"; id: string }
  | { kind: "playlist"; id: string }
  | { kind: "radio"; id: string }
  | { kind: "artist"; id: string }
  | { kind: "mv"; id: string }
  | { kind: "user"; id: string };

/** 数字 ID：NCM 资源 ID 均为正整数 */
const NUMERIC_ID = /^[1-9]\d{0,19}$/;

/** 路径后缀 → 资源类型；覆盖网页版与移动分享链接的常见形态 */
const PATH_PATTERNS: { pattern: RegExp; kind: NeteaseLinkTarget["kind"] }[] = [
  { pattern: /^\/(?:m\/)?song\/?$/, kind: "song" },
  { pattern: /^\/(?:m\/)?album\/?$/, kind: "album" },
  { pattern: /^\/(?:m\/)?playlist\/?$/, kind: "playlist" },
  { pattern: /^\/(?:m\/)?djradio\/?$/, kind: "radio" },
  { pattern: /^\/(?:m\/)?artist\/?$/, kind: "artist" },
  { pattern: /^\/(?:m\/)?mv\/?$/, kind: "mv" },
  { pattern: /^\/(?:m\/)?user\/home\/?$/, kind: "user" },
];

/** 移动分享短链域名：路径形如 /m/song?id=xxx */
const SHORT_HOSTS = new Set(["y.music.163.com", "m.music.163.com"]);

const isNeteaseHost = (host: string): boolean =>
  host === "music.163.com" ||
  host.endsWith(".music.163.com") ||
  host === "163.com" ||
  host.endsWith(".163.com");

/**
 * 从路径与查询参数里取出资源类型和 ID。
 * @param path - 资源路径
 * @param params - 查询参数
 * @returns 解析结果；路径不含已知资源时返回 undefined
 */
const matchPath = (path: string, params: URLSearchParams): NeteaseLinkTarget | undefined => {
  for (const { pattern, kind } of PATH_PATTERNS) {
    if (!pattern.test(path)) continue;
    const id = params.get("id") || params.get("userId") || "";
    if (!NUMERIC_ID.test(id)) return undefined;
    return { kind, id } as NeteaseLinkTarget;
  }
  return undefined;
};

/**
 * 解析 NCM 链接。
 * @param raw - 待解析的链接文本
 * @returns 可跳转的资源；无法识别时返回 undefined
 */
export const parseNeteaseLink = (raw: string | undefined | null): NeteaseLinkTarget | undefined => {
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (!isNeteaseHost(url.hostname)) return undefined;

  // 网页版：https://music.163.com/#/song?id=123（查询串在哈希里）
  const hash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
  if (hash) {
    const queryIndex = hash.indexOf("?");
    const hashPath = queryIndex >= 0 ? hash.slice(0, queryIndex) : hash;
    const hashParams = new URLSearchParams(queryIndex >= 0 ? hash.slice(queryIndex + 1) : "");
    const fromHash = matchPath(hashPath.startsWith("/") ? hashPath : `/${hashPath}`, hashParams);
    if (fromHash) return fromHash;
  }

  // 移动分享：https://y.music.163.com/m/song?id=123
  const fromPath = matchPath(url.pathname, url.searchParams);
  if (fromPath) return fromPath;

  // 短链域名直带 id：无法定位资源类型时按歌曲处理
  if (SHORT_HOSTS.has(url.hostname)) {
    const id = url.searchParams.get("id") || "";
    if (NUMERIC_ID.test(id)) return { kind: "song", id };
  }
  return undefined;
};

/**
 * 把 NCM 链接转成应用内跳转目标。
 * 应用内没有对应详情页的类型（MV、用户主页）返回 undefined。
 * @param raw - 待解析的链接文本
 * @returns 跳转目标；无法在应用内打开时返回 undefined
 */
export const neteaseLinkToNavigation = (
  raw: string | undefined | null,
): ResourceNavigationTarget | undefined => {
  const link = parseNeteaseLink(raw);
  if (!link) return undefined;
  switch (link.kind) {
    case "song":
      // 歌曲走播放而不是详情页；调用方用 songsByIds 播放
      return undefined;
    case "album":
      return { type: "album", source: "netease", id: link.id };
    case "playlist":
      return { type: "playlist", source: "netease", id: link.id };
    case "radio":
      return { type: "radio", source: "netease", id: link.id };
    case "artist":
      return { type: "artist", source: "netease", id: link.id };
    default:
      return undefined;
  }
};
