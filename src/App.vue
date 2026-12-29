<script setup lang="ts">
import { isAndroid } from "@/services/bridge";
import bridge, { ensureNotificationPermission } from "@/services/bridge";
import { useAndroidBack } from "@/composables/useAndroidBack";
import { useImmersive } from "@/composables/useImmersive";
import { useResponsiveLayout, deviceModeOverride } from "@/composables/useResponsiveLayout";
import { useSettingsStore } from "@/stores/settings";
import { useUserStore } from "@/stores/user";
import { useTogetherStore } from "@/stores/together";
import { useSocialStore } from "@/stores/social";
import { useTogetherDialog, useTogetherEnabled } from "@/composables/useTogetherDialog";
import { initLanSyncHost } from "@/composables/useLanSyncHost";
import { usePageZoom } from "@/composables/usePageZoom";
import { initPointerInputMode } from "@/utils/pointerInput";
import {
  extractTogetherShare,
  parseTogetherLink,
  parseTogetherSongId,
} from "@shared/utils/togetherLink";

const { deviceMode, layoutMode, isSmallWindow } = useResponsiveLayout();
const settingsStore = useSettingsStore();
const userStore = useUserStore();
const together = useTogetherStore();
const social = useSocialStore();
const togetherEnabled = useTogetherEnabled();

// Android CSS 页面缩放
usePageZoom();

// 全局动态指针输入模式：区分触屏/手写笔与鼠标，避免触屏点击残留 hover
const cleanupPointerInputMode = initPointerInputMode();
onUnmounted(() => {
  cleanupPointerInputMode();
});

// 设备形态覆盖：从 settings store 同步到 useResponsiveLayout 模块级 ref
watch(
  () => settingsStore.appearance.androidDeviceModeOverride,
  (mode) => {
    deviceModeOverride.value = mode ?? "auto";
  },
  { immediate: true },
);

// 启动局域网分享主机服务（如果已开启）
initLanSyncHost();

watchEffect(() => {
  const v = settingsStore.appearance.fontFamily;
  const root = document.documentElement.style;
  if (v) root.setProperty("--user-font", `${v}, var(--app-font)`);
  else root.removeProperty("--user-font");
});

watchEffect(() => {
  document.documentElement.toggleAttribute("data-reduced-motion", settingsStore.reducedMotion);
});

watchEffect(() => {
  document.documentElement.toggleAttribute(
    "data-advanced-effects",
    settingsStore.appearance.advancedEffects,
  );
});

watchEffect(() => {
  document.documentElement.dataset.mobileUi = isAndroid
    ? settingsStore.appearance.mobileUiStyle
    : "classic";
});

watchEffect(() => {
  const root = document.documentElement.dataset;
  root.device = deviceMode.value;
  root.layout = layoutMode.value;
});

// Android 平台标记（用于 CSS 条件化）
if (isAndroid) {
  document.documentElement.dataset.platform = "android";
  // 初始窗口模式标记，避免 watchEffect 首次执行前的样式闪烁
  document.documentElement.dataset.windowMode = isSmallWindow.value ? "small" : "full";
}

/** Android 窗口模式标记：小窗 / 全屏，用于切换 CSS 容器策略 */
watchEffect(() => {
  if (!isAndroid) return;
  document.documentElement.dataset.windowMode = isSmallWindow.value ? "small" : "full";
});

/**
 * Android 全屏模式键盘防偏移：
 * adjustNothing 在部分 ROM / WebView 版本下仍会让页面被输入法顶起，
 * 这里通过监听 visualViewport 变化强制回零，并让底部悬浮层抵消 IME 对 fixed bottom 的顶起。
 */
if (isAndroid) {
  let stableLayoutHeight = window.innerHeight;
  const updateAndroidKeyboardViewport = () => {
    const viewport = window.visualViewport;
    const activeElement = document.activeElement;
    const inputFocused =
      activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement;
    const visualKeyboardOffset = viewport
      ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      : 0;
    if (!inputFocused && visualKeyboardOffset <= 0) {
      stableLayoutHeight = window.innerHeight;
    }
    const keyboardOffset = Math.max(visualKeyboardOffset, stableLayoutHeight - window.innerHeight);
    const root = document.documentElement.style;
    // Portal 弹窗直接使用可视区域，避免 WebView 已缩小时再次扣除键盘高度。
    const visibleWidth = viewport?.width ?? window.innerWidth;
    const visibleHeight = viewport?.height ?? window.innerHeight;
    root.setProperty("--android-visual-width", `${visibleWidth}px`);
    root.setProperty("--android-visual-height", `${visibleHeight}px`);
    root.setProperty("--android-visual-top", `${viewport?.offsetTop ?? 0}px`);
    document.documentElement.toggleAttribute("data-short-viewport", visibleHeight < 240);
    root.setProperty("--android-keyboard-offset", `${keyboardOffset}px`);
    root.setProperty("--android-layout-viewport-height", `${stableLayoutHeight}px`);
  };
  updateAndroidKeyboardViewport();
  const resetScroll = () => {
    updateAndroidKeyboardViewport();
    if (isSmallWindow.value) return;
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  };
  window.visualViewport?.addEventListener("resize", resetScroll, { passive: true });
  window.visualViewport?.addEventListener("scroll", resetScroll, { passive: true });
  window.addEventListener("resize", resetScroll, { passive: true });
  onUnmounted(() => {
    window.visualViewport?.removeEventListener("resize", resetScroll);
    window.visualViewport?.removeEventListener("scroll", resetScroll);
    window.removeEventListener("resize", resetScroll);
    const root = document.documentElement.style;
    root.removeProperty("--android-visual-width");
    root.removeProperty("--android-visual-height");
    root.removeProperty("--android-visual-top");
    root.removeProperty("--android-keyboard-offset");
    root.removeProperty("--android-layout-viewport-height");
    document.documentElement.removeAttribute("data-short-viewport");
  });
}

// Android 返回键处理
useAndroidBack();

// Android 沉浸式模式：隐藏状态栏与底部导航栏
useImmersive();

// ── 一起听（Beta）：开关关闭或未登录时不启动轮询，也没有任何入口 ──
watch(
  [togetherEnabled, () => userStore.profile?.userId],
  ([enabled]) => {
    if (enabled && userStore.profile) {
      // 后台收到邀请需要系统通知；Android 13+ 首次开启时申请权限
      void ensureNotificationPermission();
      together.start();
      // 后台只拉会话列表，用于识别别人发来的新邀请
      social.setBackground(true);
    } else {
      together.disable();
      social.setBackground(false);
    }
  },
  { immediate: true },
);

/** 前台恢复时识别剪贴板里的一起听邀请；短链需跳转解析，留给面板内的粘贴入口。 */
let clipboardChecking = false;
let lastClipboardUrl = "";
const checkClipboardInvite = async (): Promise<void> => {
  const dialog = useTogetherDialog();
  if (
    !togetherEnabled.value ||
    !userStore.profile ||
    clipboardChecking ||
    dialog.open.value ||
    document.visibilityState !== "visible"
  )
    return;
  clipboardChecking = true;
  try {
    const text = await bridge.system.readClipboardText();
    const share = extractTogetherShare(text ?? "");
    if (!share || share.url === lastClipboardUrl) return;
    const invitation = parseTogetherLink(share.url);
    if (!invitation || invitation.inviterId === String(userStore.profile?.userId)) return;
    lastClipboardUrl = share.url;
    dialog.showInvitation({
      url: share.url,
      marked: share.marked,
      invitation,
      songId: parseTogetherSongId(share.url),
    });
  } catch {
    /* 剪贴板访问失败不影响播放器启动。 */
  } finally {
    clipboardChecking = false;
  }
};
onMounted(() => {
  document.addEventListener("visibilitychange", checkClipboardInvite);
});
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", checkClipboardInvite);
  together.stop();
});
</script>

<template>
  <AppBackground />
  <RouterView />
  <TogetherDialog />
</template>
