import { ref } from "vue";

/**
 * 是否有浮层遮挡歌词区域。
 * 原生歌词视图叠加在 WebView 之上：浮层与歌词区重叠时会盖住浮层并吞掉点击，
 * 需临时隐藏歌词层；不与歌词区重叠的浮层（如底栏快捷开关）不影响歌词显示。
 */
export const playerOverlayOpen = ref(false);

/** 打开中的浮层：reka-ui 的弹窗 / 气泡 / 菜单 / 下拉内容统一带 role 与 data-state */
const OVERLAY_SELECTOR = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
].join(", ");

/**
 * 判断任一打开中的浮层是否与歌词区域相交。
 * @returns 是否存在遮挡
 */
const overlayCoversLyric = (): boolean => {
  const lyric = document.querySelector("[data-player-layout='lyric']");
  if (!lyric) return false;
  const lr = lyric.getBoundingClientRect();
  if (lr.width <= 0 || lr.height <= 0) return false;
  for (const el of document.querySelectorAll(OVERLAY_SELECTOR)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.left < lr.right && r.right > lr.left && r.top < lr.bottom && r.bottom > lr.top) {
      return true;
    }
  }
  return false;
};

let observer: MutationObserver | null = null;
let consumers = 0;
let updateFn: (() => void) | null = null;

/**
 * 开始监听浮层与歌词区的遮挡关系，返回释放函数（引用计数）。
 * @returns 释放函数
 */
export const watchPlayerOverlay = (): (() => void) => {
  if (typeof MutationObserver === "undefined") return () => {};
  consumers += 1;
  if (!observer) {
    updateFn = (): void => {
      playerOverlayOpen.value = overlayCoversLyric();
    };
    // DOM 变动频繁：合并到每帧最多检测一次，避免持续读取布局拖慢渲染
    let scheduled = false;
    const scheduleUpdate = (): void => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        updateFn?.();
      });
    };
    observer = new MutationObserver(scheduleUpdate);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-state"],
    });
    window.addEventListener("resize", updateFn);
    updateFn();
  }
  return () => {
    consumers -= 1;
    if (consumers > 0) return;
    observer?.disconnect();
    observer = null;
    if (updateFn) window.removeEventListener("resize", updateFn);
    updateFn = null;
    playerOverlayOpen.value = false;
  };
};
