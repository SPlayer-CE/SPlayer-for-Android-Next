import type { PlayerLayout } from "@/types/settings";

/**
 * 可切换的播放器布局选项。
 *
 * PC / 平板横屏与手机横屏共用同一份布局定义：
 * - classic    经典默认：封面与歌词分栏
 * - fullCover  全屏封面：封面铺满并向歌词侧渐隐
 * - fullLyric  全屏歌词：歌词主导，封面缩小
 * - apple      AM 风格：圆角封面 + 内嵌控制区
 */
export const PLAYER_LAYOUT_OPTIONS: { value: PlayerLayout; labelKey: string }[] = [
  { value: "classic", labelKey: "settings.playerLayout.classic" },
  { value: "fullCover", labelKey: "settings.playerLayout.fullCover" },
  { value: "fullLyric", labelKey: "settings.playerLayout.fullLyric" },
  { value: "apple", labelKey: "settings.playerLayout.apple" },
];
