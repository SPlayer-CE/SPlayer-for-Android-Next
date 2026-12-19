/** 是否为开发环境 */
export const isDev = import.meta.env.MODE === "development" || import.meta.env.DEV;

/** 是否为 Android 目标构建（Android WebView 无 Electron preload，不存在 window.api） */
export const isAndroidTarget =
  typeof __SPLAYER_TARGET__ !== "undefined" && __SPLAYER_TARGET__ === "android";

/** 桌面端 preload 注入的系统信息；测试环境可能不存在 window.api */
const desktopSystem = isAndroidTarget ? undefined : window.api?.system;

/** 操作系统平台 */
const platform = isAndroidTarget ? "android" : (desktopSystem?.platform ?? "unknown");
/** 是否为 Windows 系统 */
export const isWin = platform === "win32";
/** 是否为 macOS 系统 */
export const isMac = platform === "darwin";
/** 是否为 Linux 系统 */
export const isLinux = platform === "linux";

/** 应用版本号 */
export const APP_VERSION = __APP_VERSION__;

/** 安装类型 */
export const INSTALL_TYPE: "nsis" | "portable" | "appx" | "dmg" | "appimage" | "unknown" =
  isAndroidTarget ? "unknown" : (desktopSystem?.installType ?? "unknown");
/** 是否为 AppX 安装 */
export const IS_APPX = INSTALL_TYPE === "appx";
/** 仓库地址 */
export const REPO_URL = __APP_REPO_URL__;
/** 项目名称 */
export const REPO_NAME = __APP_REPO_NAME__;
/** 版权署名 */
export const COPYRIGHT_HOLDER = __APP_AUTHOR__;
/** 官网地址 */
export const HOMEPAGE_URL = __APP_HOMEPAGE__;
/** 作者主页 */
export const AUTHOR_URL = __APP_AUTHOR_URL__;
/** Git 提交哈希 */
export const COMMIT_HASH = __COMMIT_HASH__;
/** Git 提交日期 */
export const COMMIT_DATE = __COMMIT_DATE__;
