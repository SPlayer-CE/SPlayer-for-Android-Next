<script lang="ts">
// 原生歌词 overlay 是全局单例。横竖屏切换时新旧两个 host 实例在同一轮 patch 中先卸载后挂载，
// 旧实例 teardown 的 clear() 若晚于新实例的 setLyrics 到达原生层，会把刚就绪的歌词清空，
// 且此后不再有 setLyrics 重发，歌词从此空白。用模块级所有权令牌让旧实例识别"后继已接管"并跳过清理。
let activeKotlinHostToken = 0;
</script>

<script setup lang="ts">
import type { PluginListenerHandle } from "@capacitor/core";
import type { LyricLine } from "@shared/types/lyrics";
import type { AndroidLyricRenderMode } from "@shared/types/settings";
import type { SpringParams } from "@/components/player/Lyrics/engine/spring";
import { isAndroidNative } from "@/services/bridge";
import { adaptiveLyricColor, cssColorToHex, rgbTripleToHex } from "@/utils/color";
import {
  AndroidMainLyric,
  loadHdrCapability,
  type AndroidMainLyricTouchExclusionRect,
} from "@/plugins/androidMainLyric";
import Lyrics from "@/components/player/Lyrics/index.vue";
import { applyScrollPreroll } from "@/components/player/Lyrics/utils/scroll-preroll";

const props = withDefaults(
  defineProps<{
    lyricLines: LyricLine[];
    initialTime?: number;
    timeOffsetMs?: number;
    playing?: boolean;
    fontWeight?: number;
    fontFamily?: string;
    alignPosition?: number;
    wordFadeWidth?: number;
    springConfig?: Partial<SpringParams>;
    inactiveAlpha?: number;
    hidePassedLines?: boolean;
    enableBlur?: boolean;
    enableWordHighlight?: boolean;
    enableFloatAnimation?: boolean;
    enableEmphasizeEffect?: boolean;
    enableWordBlockSegmentation?: boolean;
    /** 自动按可用宽度缩放歌词行字号，避免长句在窄屏换行 */
    autoFontSize?: boolean;
    showTranslation?: boolean;
    showRomanization?: boolean;
    enableHdr?: boolean;
    renderMode?: AndroidLyricRenderMode;
    unlockFpsLimit?: boolean;
    bottomExclusionHeightPx?: number;
    /** kotlin 模式下底栏收起等视口高度变化时锁定激活行锚点基准高度，只延伸底部绘制范围 */
    lockAnchorHeight?: boolean;
    visible?: boolean;
    interactive?: boolean;
    touchExclusionSelector?: string;
    /** 歌词颜色跟随背景配色（kotlin 渲染器） */
    adaptiveColor?: boolean;
  }>(),
  {
    initialTime: 0,
    timeOffsetMs: 0,
    playing: false,
    fontWeight: 700,
    fontFamily: undefined,
    alignPosition: undefined,
    wordFadeWidth: undefined,
    springConfig: undefined,
    inactiveAlpha: undefined,
    hidePassedLines: undefined,
    enableBlur: undefined,
    enableWordHighlight: undefined,
    enableFloatAnimation: undefined,
    enableEmphasizeEffect: undefined,
    enableWordBlockSegmentation: false,
    autoFontSize: true,
    showTranslation: true,
    showRomanization: true,
    enableHdr: false,
    renderMode: "legacy",
    unlockFpsLimit: undefined,
    bottomExclusionHeightPx: 0,
    lockAnchorHeight: false,
    visible: true,
    interactive: true,
    adaptiveColor: false,
  },
);

const emit = defineEmits<{
  (e: "seek", timeMs: number): void;
}>();

interface LyricHostController {
  setCurrentTime: (time: number) => void;
  freeze: () => void;
  resume: () => void;
  refreshLayout: () => void;
  suppressTapSeek: () => void;
}

const legacyRef = ref<LyricHostController | null>(null);
const kotlinHostRef = ref<HTMLElement | null>(null);
// 字号哨兵元素：width/height 各 1em，字号变化时其像素尺寸随之变化，
// 被 ResizeObserver 捕获后触发 syncKotlinConfig 重新读取 computed fontSize
const fontSentinelRef = ref<HTMLElement | null>(null);
const preparedLyricLines = computed(() => applyScrollPreroll(props.lyricLines ?? []));
const lyricLinesJson = computed(() => JSON.stringify(preparedLyricLines.value));
const activeRenderer = computed<"legacy" | "kotlin">(() =>
  props.renderMode === "kotlin" && isAndroidNative ? "kotlin" : "legacy",
);

let seekListener: PluginListenerHandle | null = null;
let resizeObserver: ResizeObserver | null = null;
let interactionObserver: MutationObserver | null = null;
let viewportRaf = 0;
let progressPushRaf = 0;
let touchStateRaf = 0;
/** 上次推送到原生的播放时间，暂停时用于判断时间是否变化 */
let lastPushedTime = -1;
let lastTouchEnabled: boolean | null = null;
/** 上次下发的原生配置签名，配置未变时跳过重复下发（原生重排开销大） */
let lastKotlinConfigKey = "";
/** 上次下发的浮层触摸排除区签名，浮层位置稳定时跳过重复下发 */
let lastTouchExclusionKey = "";
/** 浮层触摸排除区的逐帧跟踪句柄 */
let exclusionSyncRaf = 0;
/** 本实例在 kotlin 渲染激活时取得的原生层所有权令牌；从未激活过 kotlin 渲染时为 null */
let ownedKotlinHostToken: number | null = null;
// 播放器入场动画期间 getBoundingClientRect 返回过渡位置，导致视口被设为错误值。
// ResizeObserver 只监听尺寸变化不监听位置变化，无法自动修正。
// 在初始同步后延迟重新同步视口，确保动画结束后位置正确。
let postMountSyncTimers: number[] = [];
/** 弹层关闭后恢复原生歌词层的防抖计时器 */
let overlayRecoverTimer = 0;

const blockingOverlaySelector =
  '[role="dialog"]:not([data-side]), .mobile-queue-panel, .mobile-queue-sheet';

const containsBlockingOverlay = (node: Node): boolean => {
  if (!(node instanceof Element)) return false;
  return (
    node.matches(blockingOverlaySelector) || node.querySelector(blockingOverlaySelector) !== null
  );
};

const shouldHandleOverlayMutations = (mutations: MutationRecord[]): boolean =>
  mutations.some((mutation) => {
    if (mutation.type === "childList") {
      return [...mutation.addedNodes, ...mutation.removedNodes].some(containsBlockingOverlay);
    }
    if (mutation.type !== "attributes") return false;
    if (mutation.target === document.body) return true;
    return (
      mutation.target instanceof Element &&
      mutation.target.closest(blockingOverlaySelector) !== null
    );
  });

const schedulePostMountViewportSync = (): void => {
  for (const t of postMountSyncTimers) window.clearTimeout(t);
  // 420ms 覆盖 380ms 入场动画 + 一帧余量；800ms 兜底慢设备。
  // 视口同步后一并复核触摸状态：动画期间下发的视口与触摸判定都可能是过渡中间态，
  // 只在挂载时纠正视口会让原生层残留在"视口偏移/触摸被禁用"的错误状态
  const syncViewportAndTouch = (): void => {
    void syncKotlinViewport().then(() => syncKotlinTouchState(true));
  };
  postMountSyncTimers = [
    window.setTimeout(syncViewportAndTouch, 420),
    window.setTimeout(syncViewportAndTouch, 800),
  ];
};

/**
 * 检查是否有需要隐藏原生歌词层的覆盖物：
 * - SDialog / SDrawer（设置页、添加到歌单等）：role="dialog" 但无 data-side
 * - 播放列表面板（平板内嵌 .mobile-queue-panel / 手机底部 .mobile-queue-sheet）
 * Popover（快捷开关）有 data-side 属性，不在此列——用户希望快捷开关打开时歌词仍可见
 */
const hasBlockingOverlay = (): boolean => {
  if (document.querySelector('[role="dialog"][data-state="open"]:not([data-side])')) return true;
  return document.querySelector(".mobile-queue-panel, .mobile-queue-sheet") !== null;
};

let stableLayoutHeightCss = 0;
let lockedLayoutHeightCss = 0;
let anchorUnlockTimer = 0;

watch(
  () => props.lockAnchorHeight,
  (lock) => {
    window.clearTimeout(anchorUnlockTimer);
    if (lock) {
      lockedLayoutHeightCss = stableLayoutHeightCss;
    } else {
      // 展开过渡结束后交还视口高度基准，避免底栏高度动画途中锚点跳动
      anchorUnlockTimer = window.setTimeout(() => {
        lockedLayoutHeightCss = 0;
        scheduleViewportSync();
      }, 340);
    }
    scheduleViewportSync();
  },
);

const syncKotlinViewport = async (): Promise<void> => {
  if (activeRenderer.value !== "kotlin") return;
  if (!props.visible || hasBlockingOverlay()) {
    await AndroidMainLyric.hide();
    return;
  }
  const host = kotlinHostRef.value;
  if (!host) return;

  const rect = host.getBoundingClientRect();
  const reservedHeight = Math.max(0, props.bottomExclusionHeightPx);
  const dpr = window.devicePixelRatio || 1;
  const width = Math.round(rect.width * dpr);
  const height = Math.round(rect.height * dpr);

  if (width <= 0 || height <= 0) {
    await AndroidMainLyric.hide();
    return;
  }

  if (!lockedLayoutHeightCss && !props.lockAnchorHeight) {
    stableLayoutHeightCss = rect.height;
  }
  const layoutHeightCss = lockedLayoutHeightCss || 0;

  await AndroidMainLyric.setViewport({
    left: Math.round(rect.left * dpr),
    top: Math.round(rect.top * dpr),
    width,
    height,
    bottomExclusionHeight: Math.round(reservedHeight * dpr),
    cssWidth: rect.width,
    layoutHeight: Math.round(layoutHeightCss * dpr),
  });
  await AndroidMainLyric.show();
};

/** 采样失败后的重试节奏：过渡动画/瞬时遮挡会让采样短暂失效，逐档重试直到恢复 */
const TOUCH_RECOVERY_DELAYS_MS = [160, 420, 900, 1800];
let touchRecoveryTimer = 0;
let touchRecoveryAttempt = 0;

const clearTouchRecovery = (): void => {
  if (touchRecoveryTimer) {
    window.clearTimeout(touchRecoveryTimer);
    touchRecoveryTimer = 0;
  }
  touchRecoveryAttempt = 0;
};

/**
 * 触摸可用性的确定性阻塞项：只依赖可见性/交互标志与页面级锁，与过渡动画无关。
 * 返回非 null 即直接禁用且不再重试；返回 null 表示需继续用采样确认可交互性
 */
const resolveKotlinTouchBlockReason = (): string | null => {
  if (activeRenderer.value !== "kotlin") return "renderer";
  if (!props.visible || !props.interactive) return "visibility";
  if (hasBlockingOverlay()) return "overlay";
  if (document.body.hasAttribute("data-scroll-locked")) return "scroll-lock";
  if (document.body.style.pointerEvents === "none") return "pointer-events";

  const host = kotlinHostRef.value;
  if (!host) return "host";
  const rect = host.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return "size";
  return null;
};

/**
 * 采样歌词区是否真实可交互：过渡动画/浮层展开期间采样点可能暂时命中歌词层之外的元素，
 * 因此失败结果不稳定——交由重试确认，不能直接当作长期禁用
 */
const isKotlinTouchReachable = (): boolean => {
  const host = kotlinHostRef.value;
  if (!host) return false;
  const interactionRoot = host.parentElement ?? host;
  const rect = host.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;

  const inset = Math.min(24, Math.max(8, Math.min(rect.width, rect.height) * 0.12));
  // 底栏排除区内的采样点会被 .lyric-floating-controls 的子元素遮挡，
  // 导致整个歌词层触摸被禁用；将底部采样点上移到排除区之外。
  const bottomY = Math.max(rect.top + inset, rect.bottom - props.bottomExclusionHeightPx - inset);
  const samplePoints: Array<[number, number]> = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + inset, rect.top + inset],
    [rect.right - inset, rect.top + inset],
    [rect.left + inset, bottomY],
    [rect.right - inset, bottomY],
  ];

  for (const [x, y] of samplePoints) {
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) continue;
    const topElement = document.elementFromPoint(x, y);
    if (!topElement) continue;
    if (interactionRoot.contains(topElement)) return true;
  }

  return false;
};

/**
 * 采样失败但无确定性阻塞时调度重试，并顺带重试视口同步
 * （过渡期间 getBoundingClientRect 会返回中间位置，视口需要一并修正）
 */
const scheduleKotlinTouchRecovery = (): void => {
  if (touchRecoveryTimer || touchRecoveryAttempt >= TOUCH_RECOVERY_DELAYS_MS.length) return;
  const delay = TOUCH_RECOVERY_DELAYS_MS[touchRecoveryAttempt++] ?? 0;
  touchRecoveryTimer = window.setTimeout(() => {
    touchRecoveryTimer = 0;
    if (activeRenderer.value !== "kotlin") {
      clearTouchRecovery();
      return;
    }
    void syncKotlinViewport().then(() => syncKotlinTouchState(true));
  }, delay);
};

const syncKotlinTouchState = async (force = false): Promise<void> => {
  if (activeRenderer.value !== "kotlin") {
    lastTouchEnabled = null;
    clearTouchRecovery();
    return;
  }
  const blockReason = resolveKotlinTouchBlockReason();
  if (blockReason !== null) {
    clearTouchRecovery();
    if (!force && lastTouchEnabled === false) return;
    lastTouchEnabled = false;
    await AndroidMainLyric.setTouchEnabled({ enabled: false });
    return;
  }
  const enabled = isKotlinTouchReachable();
  if (enabled) clearTouchRecovery();
  if (!force && lastTouchEnabled === enabled) {
    if (!enabled) scheduleKotlinTouchRecovery();
    return;
  }
  lastTouchEnabled = enabled;
  await AndroidMainLyric.setTouchEnabled({ enabled });
  if (!enabled) scheduleKotlinTouchRecovery();
};

/**
 * 解析浮层触摸排除区：浮层经 portal 渲染在歌词层之上，位置随碰撞翻转/开合动画变化，
 * 因此按选择器实时取矩形，换算为屏幕物理像素（与 setViewport 同一坐标系）
 */
const resolveTouchExclusionRects = (): AndroidMainLyricTouchExclusionRect[] => {
  const selector = props.touchExclusionSelector;
  if (!selector) return [];
  const dpr = window.devicePixelRatio || 1;
  const rects: AndroidMainLyricTouchExclusionRect[] = [];
  document.querySelectorAll<HTMLElement>(selector).forEach((element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    rects.push({
      left: Math.round(rect.left * dpr),
      top: Math.round(rect.top * dpr),
      right: Math.round(rect.right * dpr),
      bottom: Math.round(rect.bottom * dpr),
    });
  });
  return rects;
};

const syncKotlinTouchExclusion = async (force = false): Promise<void> => {
  if (activeRenderer.value !== "kotlin") return;
  const rects = resolveTouchExclusionRects();
  const key = rects
    .map((rect) => `${rect.left},${rect.top},${rect.right},${rect.bottom}`)
    .join(";");
  if (!force && key === lastTouchExclusionKey) return;
  lastTouchExclusionKey = key;
  await AndroidMainLyric.setTouchExclusionRects({ rects });
};

const stopTouchExclusionTracking = (): void => {
  window.cancelAnimationFrame(exclusionSyncRaf);
  exclusionSyncRaf = 0;
};

// 浮层开合动画期间矩形逐帧变化，用 RAF 跟踪并在位置稳定后跳过下发
const startTouchExclusionTracking = (): void => {
  stopTouchExclusionTracking();
  void syncKotlinTouchExclusion();
  const step = (): void => {
    exclusionSyncRaf = window.requestAnimationFrame(() => {
      exclusionSyncRaf = 0;
      void syncKotlinTouchExclusion();
      if (props.touchExclusionSelector) step();
    });
  };
  step();
};

const scheduleViewportSync = (): void => {
  if (activeRenderer.value !== "kotlin") return;
  window.cancelAnimationFrame(viewportRaf);
  viewportRaf = window.requestAnimationFrame(() => {
    void syncKotlinViewport();
    void syncKotlinConfig();
    void syncKotlinTouchState();
  });
};

const scheduleKotlinTouchSync = (): void => {
  if (activeRenderer.value !== "kotlin") return;
  window.cancelAnimationFrame(touchStateRaf);
  touchStateRaf = window.requestAnimationFrame(() => {
    void syncKotlinTouchState();
  });
};

/**
 * 触摸失效兜底：原生歌词层触摸被禁用期间，触摸事件会落到 WebView，
 * 借 pointerdown 重新评估一次，避免采样瞬时失败造成的长期"歌词行点不动"
 */
const probeKotlinTouchState = (): void => {
  if (lastTouchEnabled !== false) return;
  void syncKotlinTouchState();
};

const syncKotlinConfig = async (): Promise<void> => {
  if (activeRenderer.value !== "kotlin") return;
  const host = kotlinHostRef.value;
  if (!host) return;

  const style = getComputedStyle(host);
  const inherited = getComputedStyle(host.parentElement ?? host);
  const dpr = window.devicePixelRatio || 1;
  const rootStyle = getComputedStyle(document.documentElement);
  // 跟随背景配色：取背景主色推导同色相、可读深浅的歌词颜色
  const adaptiveHex = props.adaptiveColor
    ? adaptiveLyricColor(rootStyle.getPropertyValue("--s-cover-base").trim())
    : null;
  // 原生 Color.parseColor 只认 #RRGGBB，不能直接下发 rgb(r g b)
  const textColor =
    adaptiveHex ??
    rgbTripleToHex(rootStyle.getPropertyValue("--s-cover")) ??
    cssColorToHex(inherited.color) ??
    cssColorToHex(style.color) ??
    "#FFFFFF";
  // 页面缩放通过祖先 transform 实现，原生叠加层按物理像素绘制，需要同步乘上缩放比
  const pageZoom = Number.parseFloat(rootStyle.getPropertyValue("--page-zoom-ratio")) || 1;
  const fontSizePx = (Number.parseFloat(style.fontSize) || 34) * pageZoom * dpr;

  // 原生 setConfig 会清空字形缓存并全量重排，重复下发相同配置会造成明显卡顿，
  // 因此按内容去重：视口同步等高频路径只在配置真正变化时才下发
  const config = {
    fontSizePx,
    autoFontSize: props.autoFontSize ?? true,
    // 字重原样下发：原生侧按「≥600 且超过字体族可提供档位」判定合成加粗，系统族以 Bold(700) 为上限
    // （详见 LyricTypefaceResolver.SYSTEM_FAMILY_MAX_WEIGHT），只有超过 Bold 的请求才会补合成。
    // 此前这里把字重 ×2 恒下发 1000，等于对任何字体都强制合成加粗——既有真 Bold 被再描一圈边
    // （大字号 CJK 密笔画字粘连），又掩盖了族内档位不足的问题，故改为原样下发
    fontWeight: props.fontWeight,
    fontFamily: props.fontFamily,
    // 分语种歌词字体：与 Web 端 :lang(zh/ja/ko/und-Latn) 同源的 CSS 变量，继承自歌词容器
    fontFamilyChinese: style.getPropertyValue("--lyric-font-zh").trim() || undefined,
    fontFamilyJapanese: style.getPropertyValue("--lyric-font-ja").trim() || undefined,
    fontFamilyKorean: style.getPropertyValue("--lyric-font-ko").trim() || undefined,
    fontFamilyLatin: style.getPropertyValue("--lyric-font-latin").trim() || undefined,
    textColor,
    inactiveAlpha: props.inactiveAlpha ?? 0.2,
    alignPosition: props.alignPosition ?? 0.35,
    wordFadeWidth: props.wordFadeWidth ?? 0.5,
    hidePassedLines: props.hidePassedLines ?? false,
    enableBlur: props.enableBlur ?? false,
    enableWordHighlight: props.enableWordHighlight ?? true,
    enableFloatAnimation: props.enableFloatAnimation ?? false,
    enableEmphasizeEffect: props.enableEmphasizeEffect ?? false,
    enableWordBlockSegmentation: props.enableWordBlockSegmentation ?? false,
    showTranslation: props.showTranslation ?? true,
    showRomanization: props.showRomanization ?? true,
    enableHdr: props.enableHdr ?? false,
    springMass: props.springConfig?.mass,
    springDamping: props.springConfig?.damping,
    springStiffness: props.springConfig?.stiffness,
  };
  const configKey = JSON.stringify(config);
  if (configKey === lastKotlinConfigKey) return;
  lastKotlinConfigKey = configKey;
  await AndroidMainLyric.setConfig(config);
};

const syncKotlinLyrics = async (): Promise<void> => {
  if (activeRenderer.value !== "kotlin") return;
  await AndroidMainLyric.setLyrics({ linesJson: lyricLinesJson.value });
};

const syncKotlinTimeOffset = async (): Promise<void> => {
  if (activeRenderer.value !== "kotlin") return;
  await AndroidMainLyric.setTimeOffset({ timeOffsetMs: Math.round(props.timeOffsetMs ?? 0) });
};

/**
 * Kotlin 原生渲染器通过 timeOffsetMs 自行叠加偏移，前端传入的是已叠加偏移的歌词时间，
 * 推送前扣除偏移，避免原生侧重复叠加。
 * @param time - 前端歌词时间（含偏移，毫秒）
 * @returns 原生原始播放时间（毫秒）
 */
const toKotlinTime = (time: number): number => Math.round(time - (props.timeOffsetMs ?? 0));

const pushKotlinProgress = (time: number, force = false): void => {
  if (activeRenderer.value !== "kotlin") return;
  if (!props.visible) return;
  const nativeTime = toKotlinTime(time);
  if (!force) {
    if (props.playing) return;
    // 暂停时时间不变，仅在时间确实变化时推送
    if (Math.abs(nativeTime - lastPushedTime) < 50) return;
  }
  lastPushedTime = nativeTime;
  window.cancelAnimationFrame(progressPushRaf);
  progressPushRaf = window.requestAnimationFrame(() => {
    void AndroidMainLyric.updateProgress({
      timeMs: nativeTime,
      playing: !!props.playing,
    });
  });
};

const teardownKotlinRenderer = async (): Promise<void> => {
  window.cancelAnimationFrame(viewportRaf);
  window.cancelAnimationFrame(progressPushRaf);
  window.cancelAnimationFrame(touchStateRaf);
  stopTouchExclusionTracking();
  clearTouchRecovery();
  lastTouchEnabled = null;
  lastKotlinConfigKey = "";
  lastTouchExclusionKey = "";
  // 非 native 环境（LAN 网页客户端/预览）无原生歌词层，跳过 clear 避免插件 web 端未实现报错
  if (!isAndroidNative) return;
  // 延迟一个宏任务再清理：同一轮 patch 中后继 host 的 setup 已同步完成并接管令牌，
  // 所有权已移交时跳过 clear，避免把后继刚推送的歌词清掉（横竖屏切换后歌词空白）。
  // 无后继（正常收起播放器）时令牌未变，照常清理。
  await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
  if (ownedKotlinHostToken !== null && ownedKotlinHostToken !== activeKotlinHostToken) return;
  // 清空排除区：渲染器拆除后视图可能被复用，残留矩形会让对应区域的歌词触摸失效
  await AndroidMainLyric.setTouchExclusionRects({ rects: [] });
  await AndroidMainLyric.clear();
};

const setCurrentTime = (time: number): void => {
  if (activeRenderer.value === "kotlin") {
    pushKotlinProgress(time);
    return;
  }
  legacyRef.value?.setCurrentTime(time);
};

const freeze = (): void => {
  if (activeRenderer.value === "kotlin") {
    void AndroidMainLyric.freeze();
    return;
  }
  legacyRef.value?.freeze();
};

const resume = (): void => {
  if (activeRenderer.value === "kotlin") {
    if (!props.visible) return;
    void AndroidMainLyric.resume();
    pushKotlinProgress(props.initialTime ?? 0, true);
    return;
  }
  legacyRef.value?.resume();
};

const refreshLayout = (): void => {
  if (activeRenderer.value === "kotlin") {
    scheduleViewportSync();
    void AndroidMainLyric.refreshLayout();
    return;
  }
  legacyRef.value?.refreshLayout();
};

const suppressTapSeek = (): void => {
  if (activeRenderer.value === "kotlin") {
    void AndroidMainLyric.suppressTapSeek();
    return;
  }
  legacyRef.value?.suppressTapSeek();
};

defineExpose({ setCurrentTime, freeze, resume, refreshLayout, suppressTapSeek });

watch(
  activeRenderer,
  async (mode) => {
    if (mode === "kotlin") {
      // 接管原生层所有权：后继实例在 setup（同一微任务）内同步认领，
      // 使前一个实例延迟执行的 teardown 能识别移交并跳过 clear
      ownedKotlinHostToken = ++activeKotlinHostToken;
      await nextTick();
      if (kotlinHostRef.value) resizeObserver?.observe(kotlinHostRef.value);
      if (fontSentinelRef.value) resizeObserver?.observe(fontSentinelRef.value);
      await syncKotlinLyrics();
      await syncKotlinConfig();
      await syncKotlinTimeOffset();
      await syncKotlinViewport();
      await syncKotlinTouchState(true);
      pushKotlinProgress(props.initialTime ?? 0, true);
      schedulePostMountViewportSync();
      return;
    }
    if (kotlinHostRef.value) resizeObserver?.unobserve(kotlinHostRef.value);
    if (fontSentinelRef.value) resizeObserver?.unobserve(fontSentinelRef.value);
    await teardownKotlinRenderer();
  },
  { immediate: true },
);

watch(
  () => props.visible,
  async (visible) => {
    if (activeRenderer.value !== "kotlin") return;
    if (!visible) {
      // 确定性禁用：取消采样重试，避免隐藏态被重试重新开启触摸
      clearTouchRecovery();
      await AndroidMainLyric.setTouchEnabled({ enabled: false });
      lastTouchEnabled = false;
      await AndroidMainLyric.hide();
      await AndroidMainLyric.freeze();
      return;
    }
    await AndroidMainLyric.resume();
    await nextTick();
    await syncKotlinConfig();
    await syncKotlinTimeOffset();
    await syncKotlinViewport();
    await syncKotlinTouchState(true);
    pushKotlinProgress(props.initialTime ?? 0, true);
    schedulePostMountViewportSync();
  },
  { flush: "post" },
);

watch(
  () => props.interactive,
  (interactive) => {
    if (!interactive) {
      // 立即禁用触摸，不等 RAF——弹层 Transition 期间 MutationObserver 会反复
      // 取消并重新调度 RAF，导致 setTouchEnabled(false) 延迟多帧才到达原生层，
      // 这段时间原生覆盖层仍在消费本该传递给弹层的触摸事件。
      window.cancelAnimationFrame(touchStateRaf);
      // 确定性禁用：取消采样重试，避免弹层存续期间被重试重新开启
      clearTouchRecovery();
      if (lastTouchEnabled !== false) {
        lastTouchEnabled = false;
        void AndroidMainLyric.setTouchEnabled({ enabled: false });
      }
      return;
    }
    scheduleKotlinTouchSync();
  },
  { flush: "post" },
);

watch(
  // 渲染器切到 kotlin 时浮层可能已打开，用组合表达式保证此时重新开始跟踪
  () => (activeRenderer.value === "kotlin" ? props.touchExclusionSelector : undefined),
  (selector) => {
    if (!selector) {
      // 浮层关闭后立即清空排除区，避免浮层消失期间残留矩形继续放行触摸
      stopTouchExclusionTracking();
      void syncKotlinTouchExclusion(true);
      return;
    }
    startTouchExclusionTracking();
  },
  { flush: "post" },
);

watch(
  lyricLinesJson,
  async () => {
    await syncKotlinLyrics();
    // 切歌后重新同步视口+触摸状态，确保竖屏 .lyric-page 的 pointer-events
    // 过渡不会让原生层残留旧的触摸禁用状态
    scheduleViewportSync();
  },
  { flush: "post" },
);

watch(
  () => [
    props.fontWeight,
    props.fontFamily,
    props.alignPosition,
    props.wordFadeWidth,
    props.inactiveAlpha,
    props.hidePassedLines,
    props.enableBlur,
    props.enableWordHighlight,
    props.enableFloatAnimation,
    props.enableEmphasizeEffect,
    props.enableWordBlockSegmentation,
    props.autoFontSize,
    props.showTranslation,
    props.showRomanization,
    props.enableHdr,
    props.adaptiveColor,
    props.bottomExclusionHeightPx,
    props.springConfig?.mass,
    props.springConfig?.damping,
    props.springConfig?.stiffness,
  ],
  () => {
    void syncKotlinConfig();
    scheduleViewportSync();
  },
  { flush: "post" },
);

watch(
  () => props.timeOffsetMs,
  () => {
    void syncKotlinTimeOffset();
  },
);

watch(
  () => props.playing,
  () => {
    pushKotlinProgress(props.initialTime ?? 0, true);
  },
);

watch(
  () => props.initialTime,
  (time) => {
    if (!props.playing) pushKotlinProgress(time ?? 0, true);
  },
);

onMounted(async () => {
  if (isAndroidNative) {
    loadHdrCapability();
    seekListener = await AndroidMainLyric.addListener("seek", (event) => {
      if (activeRenderer.value !== "kotlin") return;
      const timeMs = Number(event.timeMs ?? 0);
      if (Number.isFinite(timeMs) && timeMs >= 0) emit("seek", timeMs);
    });
  }

  resizeObserver = new ResizeObserver(() => {
    scheduleViewportSync();
  });
  if (kotlinHostRef.value) resizeObserver.observe(kotlinHostRef.value);
  if (fontSentinelRef.value) resizeObserver.observe(fontSentinelRef.value);
  if (document.body) {
    // 原生歌词层挂在 Activity 顶层，高于整个 WebView。
    // Dialog/Drawer 打开时需要隐藏原生歌词层（视觉穿透 + 触摸穿透）；
    // Popover（快捷开关）不隐藏——用户希望快捷开关打开时歌词仍可见。
    interactionObserver = new MutationObserver((mutations) => {
      if (!shouldHandleOverlayMutations(mutations)) return;
      if (hasBlockingOverlay()) {
        // 立即禁用触摸并隐藏原生歌词层，不等 RAF——
        // Transition 动画期间 MutationObserver 反复触发会延迟 RAF 回调。
        window.cancelAnimationFrame(touchStateRaf);
        window.cancelAnimationFrame(viewportRaf);
        window.clearTimeout(overlayRecoverTimer);
        // 确定性禁用：取消采样重试，避免弹层存续期间被重试重新开启触摸
        clearTouchRecovery();
        if (lastTouchEnabled !== false) {
          lastTouchEnabled = false;
          void AndroidMainLyric.setTouchEnabled({ enabled: false });
        }
        void AndroidMainLyric.hide();
        return;
      }
      // 弹层关闭后恢复显示——用 setTimeout 防抖而非 RAF。
      // RAF 在 Transition 期间会被反复取消，导致 show() 延迟多帧甚至永不执行。
      window.clearTimeout(overlayRecoverTimer);
      overlayRecoverTimer = window.setTimeout(() => {
        overlayRecoverTimer = 0;
        if (hasBlockingOverlay()) return;
        void syncKotlinViewport();
        void syncKotlinTouchState(true);
        pushKotlinProgress(props.initialTime ?? 0, true);
      }, 120);
    });
    interactionObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "class",
        "style",
        "data-state",
        "open",
        "data-scroll-locked",
        "data-aria-hidden",
      ],
    });
  }
  window.addEventListener("resize", scheduleViewportSync, { passive: true });
  window.addEventListener("scroll", scheduleKotlinTouchSync, { passive: true, capture: true });
  window.addEventListener("pointerdown", probeKotlinTouchState, { passive: true, capture: true });
});

onBeforeUnmount(async () => {
  for (const t of postMountSyncTimers) window.clearTimeout(t);
  postMountSyncTimers = [];
  window.clearTimeout(overlayRecoverTimer);
  overlayRecoverTimer = 0;
  window.clearTimeout(anchorUnlockTimer);
  resizeObserver?.disconnect();
  resizeObserver = null;
  interactionObserver?.disconnect();
  interactionObserver = null;
  seekListener?.remove();
  seekListener = null;
  window.removeEventListener("resize", scheduleViewportSync);
  window.removeEventListener("scroll", scheduleKotlinTouchSync, true);
  window.removeEventListener("pointerdown", probeKotlinTouchState, true);
  await teardownKotlinRenderer();
});
</script>

<template>
  <Lyrics
    v-if="activeRenderer === 'legacy'"
    ref="legacyRef"
    :lyric-lines="props.lyricLines"
    :initial-time="props.initialTime"
    :playing="props.playing"
    :font-weight="props.fontWeight"
    :font-family="props.fontFamily"
    :align-position="props.alignPosition"
    :word-fade-width="props.wordFadeWidth"
    :spring-config="props.springConfig"
    :inactive-alpha="props.inactiveAlpha"
    :hide-passed-lines="props.hidePassedLines"
    :enable-blur="props.enableBlur"
    :enable-word-highlight="props.enableWordHighlight"
    :enable-float-animation="props.enableFloatAnimation"
    :enable-emphasize-effect="props.enableEmphasizeEffect"
    :enable-word-block-segmentation="props.enableWordBlockSegmentation"
    :auto-font-size="props.autoFontSize"
    :show-translation="props.showTranslation"
    :show-romanization="props.showRomanization"
    :unlock-fps-limit="props.unlockFpsLimit"
    @seek="emit('seek', $event)"
  />
  <div v-else ref="kotlinHostRef" class="android-main-lyric-host">
    <div ref="fontSentinelRef" class="font-size-sentinel" />
  </div>
</template>

<style scoped>
.android-main-lyric-host {
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.font-size-sentinel {
  position: absolute;
  width: 1em;
  height: 1em;
  visibility: hidden;
  pointer-events: none;
}
</style>
