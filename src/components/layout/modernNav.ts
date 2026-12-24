import { SIDEBAR_NAV_META, type SidebarNavEntry } from "./sidebarNav";

/** 新版移动端主导航项 */
export const MODERN_NAV_KEYS = ["/", "/library", "/liked", "/history"] as const;

/** 新版移动端主导航条目 */
export const MODERN_NAV_ENTRIES: SidebarNavEntry[] = MODERN_NAV_KEYS.map(
  (key) => SIDEBAR_NAV_META[key],
).filter((entry): entry is SidebarNavEntry => !!entry);

const LIBRARY_PREFIXES = [
  "/library",
  "/artists/local",
  "/albums/local",
  "/folders",
  "/stats",
  "/streaming",
  "/collection/local/",
  "/artist/local/",
  "/album/local/",
];

/**
 * 判断路由是否命中主导航项
 * @param path - 当前路由路径
 * @param key - 主导航项路径
 * @returns 是否处于激活态
 */
export const isModernNavActive = (path: string, key: string): boolean => {
  if (key === "/") return path === "/";
  if (key === "/library") {
    return LIBRARY_PREFIXES.some(
      (prefix) => path === prefix.replace(/\/$/, "") || path.startsWith(prefix),
    );
  }
  return path === key || path.startsWith(`${key}/`);
};
