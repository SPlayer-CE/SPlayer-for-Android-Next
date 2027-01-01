import type { Component } from "vue";
import IconLucideHome from "~icons/lucide/home";
import IconLucideLayoutGrid from "~icons/lucide/layout-grid";
import IconLucideRadio from "~icons/lucide/radio";
import IconLucideLibrary from "~icons/lucide/library";
import IconLucideSearch from "~icons/lucide/search";

/** AM 主导航项 */
export interface AmNavItem {
  /** 路由 path */
  path: string;
  /** 文案 i18n 键 */
  labelKey: string;
  icon: Component;
}

/** AM 底部标签栏 5 个主导航项（顺序与 Apple Music 一致） */
export const AM_NAV_ITEMS: AmNavItem[] = [
  { path: "/", labelKey: "am.nav.home", icon: IconLucideHome },
  { path: "/discover", labelKey: "am.nav.discover", icon: IconLucideLayoutGrid },
  { path: "/radio", labelKey: "am.nav.radio", icon: IconLucideRadio },
  { path: "/music-library", labelKey: "am.nav.library", icon: IconLucideLibrary },
  { path: "/search", labelKey: "am.nav.search", icon: IconLucideSearch },
];

/** AM 手机竖屏是否为主标签页（主标签页不显示常驻顶栏，由页面内大标题承担头部） */
export const isAmMainTabPath = (path: string, query?: Record<string, unknown>): boolean => {
  if (path === "/search") return !query?.q;
  return ["/", "/discover", "/radio", "/music-library"].includes(path);
};

/**
 * 判断导航项是否激活（歌单等非主标签子页默认回落到「主页」激活，与 AM 一致）
 * @param path - 当前路由 path
 * @param target - 导航项 path
 * @returns 是否激活
 */
const isLibraryNavPath = (path: string): boolean =>
  path.startsWith("/music-library") ||
  path.startsWith("/playlists") ||
  path.startsWith("/liked") ||
  path.startsWith("/favorites") ||
  path.startsWith("/library") ||
  path.startsWith("/artists") ||
  path.startsWith("/albums");

export const isAmNavActive = (path: string, target: string): boolean => {
  if (target === "/music-library") return isLibraryNavPath(path);
  const inOtherTab =
    isLibraryNavPath(path) ||
    AM_NAV_ITEMS.some(
      (item) =>
        item.path !== "/" &&
        item.path !== "/music-library" &&
        (path === item.path || path.startsWith(`${item.path}/`)),
    );
  if (target === "/") return path === "/" || !inOtherTab;
  if (target === "/search") return path === "/search" || path.startsWith("/search/");
  return path === target || path.startsWith(`${target}/`);
};
