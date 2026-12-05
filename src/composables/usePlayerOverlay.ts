import { ref } from "vue";

/**
 * 播放器内的大面积浮层（歌单选择等）是否打开。
 * 原生歌词视图叠加在 WebView 之上，打开此类弹窗时需临时隐藏歌词层避免遮挡。
 */
export const playerOverlayOpen = ref(false);
