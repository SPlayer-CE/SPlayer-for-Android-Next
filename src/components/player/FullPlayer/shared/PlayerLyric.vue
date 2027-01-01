<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { usePlaybackTime } from "@/composables/usePlaybackTime";
import { getCurrentTime } from "@/services/playback";
import { isAndroid, isAndroidNative } from "@/services/bridge";
import { playerOverlayOpen, watchPlayerOverlay } from "@/composables/usePlayerOverlay";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import Lyrics from "@/components/player/Lyrics/index.vue";
import AMLLLyrics from "@/components/player/Lyrics/AMLLLyrics.vue";
import AndroidMainLyricHost from "../AndroidMainLyricHost.vue";
import * as player from "@/core/player";
import { useFullPlayer } from "../context";

const props = withDefaults(
  defineProps<{
    /** 当前布局下歌词区域是否可见 */
    visible: boolean;
    /** 歌词区域是否可交互（false 时原生歌词层放行触摸，交由下层 WebView 处理） */
    interactive?: boolean;
    /** 原生歌词层底栏隐藏延伸视口时锁定当前行锚点位置 */
    lockAnchorHeight?: boolean;
  }>(),
  { interactive: true, lockAnchorHeight: false },
);

const status = useStatusStore();
const media = useMediaStore();
const settings = useSettingsStore();
const { lyricMounted, contentActive, onLyricReady } = useFullPlayer();

interface LyricController {
  setCurrentTime: (time: number, isSeek?: boolean) => void;
  freeze: () => void;
  resume: () => void;
  refreshLayout?: () => void;
}

const lyricRef = ref<LyricController | null>(null);
const initialLyricTimeMs = ref(0);
const hasLyric = computed(() => media.parsedLyric.length > 0 || media.lyricLoading);

/**
 * 歌词渲染表面：AMLL 引擎优先，Android 走原生宿主（kotlin/legacy 双模），其余用物理引擎
 * @returns 渲染表面标识
 */
const lyricSurface = computed<"amll" | "native" | "web">(() => {
  if (settings.lyric.engine === "amll") return "amll";
  return isAndroid ? "native" : "web";
});

/** 原生歌词渲染模式：kotlin 由原生 Canvas 绘制，legacy 为 WebView 内渲染 */
const androidLyricRenderMode = computed(() =>
  isAndroid && settings.lyric.engine === "kotlin" ? "kotlin" : "legacy",
);
/** kotlin 模式下歌词时钟由原生驱动，前端停止自身 RAF 推送 */
const usesNativeKotlinLyricClock = computed(
  () => isAndroidNative && androidLyricRenderMode.value === "kotlin",
);

const springConfig = computed(() => ({
  mass: settings.lyric.springMass,
  damping: settings.lyric.springDamping,
  stiffness: settings.lyric.springStiffness,
}));

/**
 * 读取叠加单曲偏移后的歌词时间
 * @returns 歌词时间（毫秒）
 */
const lyricTimeMs = (): number => getCurrentTime() + status.lyricOffsetMs;

const { start: startTick, stop: stopTick } = usePlaybackTime((currentMs) => {
  if (!status.trackLoading && !media.lyricLoading) {
    lyricRef.value?.setCurrentTime(currentMs + status.lyricOffsetMs, player.isSeeking());
  }
});

/** 仅在歌词实际可见时推送时间并运行渲染器；kotlin 原生模式由原生主导时钟 */
const syncActivity = (): void => {
  if (lyricMounted.value && contentActive.value && props.visible) {
    lyricRef.value?.setCurrentTime(lyricTimeMs());
    lyricRef.value?.resume();
    if (usesNativeKotlinLyricClock.value) stopTick();
    else startTick();
  } else {
    stopTick();
    lyricRef.value?.freeze();
  }
};

watch(
  [lyricMounted, contentActive, () => props.visible, usesNativeKotlinLyricClock, hasLyric],
  syncActivity,
  { flush: "post" },
);

// 布局切换会重建本组件，此时各项依赖已全部就绪、监听不会再触发，需在挂载后主动同步一次
onMounted(() => nextTick(syncActivity));

// 弹层（布局切换、歌单选择、菜单等）打开时隐藏原生歌词层，避免遮挡与吞掉点击
let releaseOverlayWatch: (() => void) | null = null;
onMounted(() => {
  releaseOverlayWatch = watchPlayerOverlay();
});
onBeforeUnmount(() => {
  releaseOverlayWatch?.();
  releaseOverlayWatch = null;
});

/** 物理引擎首帧布局完成回调 */
const onReady = (): void => {
  syncActivity();
  onLyricReady();
};

// AMLL 与原生宿主没有 ready 事件，挂载可见后直接通知壳层安排可视化
watch(
  [lyricSurface, lyricMounted, () => props.visible],
  () => {
    if (lyricSurface.value === "web") return;
    if (!lyricMounted.value || !props.visible) return;
    nextTick(onLyricReady);
  },
  { flush: "post" },
);

// 挂载前记录初始时间；布局切换重建时同样生效。无歌词时引擎不会挂载，直接按就绪处理
watch(
  lyricMounted,
  (mounted) => {
    if (!mounted) return;
    initialLyricTimeMs.value = lyricTimeMs();
    if (!hasLyric.value) onLyricReady();
  },
  { immediate: true },
);

watch(hasLyric, (value) => {
  if (!lyricMounted.value) return;
  if (value) {
    initialLyricTimeMs.value = lyricTimeMs();
    return;
  }
  onLyricReady();
});

// 歌词变化时先推送精确时间
watch(
  () => media.parsedLyric,
  () => lyricRef.value?.setCurrentTime(lyricTimeMs()),
);

// 切换歌词引擎时，重新计算初始并推送时间
watch(
  () => settings.lyric.engine,
  () => {
    initialLyricTimeMs.value = lyricTimeMs();
    nextTick(syncActivity);
  },
);

const handleLyricSeek = async (timeMs: number): Promise<void> => {
  await player.seek(timeMs);
  if (!status.isPlaying) await player.play();
};

const { isAndroidTablet, isPhoneLandscape } = useResponsiveLayout();

// 手机横屏走 LAYOUTS 布局而非 FullPlayerMobile，需在此接入独立的横屏字号；
// 滑块 16~40px 直接对应实际 CSS 像素，不套用桌面 1080p 视口高度缩放。
// 其余场景使用页面缩放补偿后的视口高度，避免缩放时字号被二次缩小。
const lyricFontSize = computed(() => {
  if (isPhoneLandscape.value) return `${settings.lyric.fontSizeLandscape}px`;
  return settings.lyric.adaptiveFontSize
    ? `calc(${settings.lyric.fontSize} / 1080 * var(--page-zoom-100vh, 100vh))`
    : `${settings.lyric.fontSize}px`;
});

const lyricSubFontSize = computed(() => {
  if (settings.lyric.translationFontSizeFollowMain) return "max(0.5em, 12px)";
  return settings.lyric.adaptiveFontSize
    ? `max(12px, calc(${settings.lyric.translationFontSize} / 1080 * var(--page-zoom-100vh, 100vh)))`
    : `${settings.lyric.translationFontSize}px`;
});

// 平板横屏歌词左右留白，与手机版横屏保持一致
const tabletPadding = computed(() =>
  isAndroidTablet.value ? settings.lyric.landscapeLyricPaddingX : 0,
);
</script>

<template>
  <!-- 字号设在外层，让布局插入的头部信息与歌词同比缩放 -->
  <div class="relative flex-1 min-h-0 flex flex-col" :style="{ fontSize: lyricFontSize }">
    <slot name="header" />
    <div
      data-player-layout="lyric"
      class="lyric-area relative flex-1 min-h-0"
      :style="{
        '--lp-credit-opacity': '1',
        '--lp-sub-font-size': lyricSubFontSize,
        paddingInline: `max(0px, ${tabletPadding}px)`,
        marginInline: `min(0px, ${tabletPadding}px)`,
        fontWeight: String(settings.lyric.fontWeight),
        fontFamily: settings.lyric.fontFamily || undefined,
        '--lyric-font-zh': settings.lyric.fontFamilyChinese || undefined,
        '--lyric-font-ja': settings.lyric.fontFamilyJapanese || undefined,
        '--lyric-font-ko': settings.lyric.fontFamilyKorean || undefined,
        '--lyric-font-latin': settings.lyric.fontFamilyLatin || undefined,
        mixBlendMode: settings.lyric.lyricBlendMode,
      }"
    >
      <AMLLLyrics
        v-if="lyricMounted && hasLyric && lyricSurface === 'amll'"
        ref="lyricRef"
        :lyric-lines="media.parsedLyric"
        :initial-time="initialLyricTimeMs"
        :time-offset-ms="status.lyricOffsetMs"
        :playing="status.isPlaying"
        :align-position="settings.lyric.alignPosition"
        :word-fade-width="settings.lyric.wordFadeWidth"
        :hide-passed-lines="settings.lyric.hidePassedLines"
        :enable-blur="settings.lyric.enableBlur"
        :show-translation="settings.lyric.showTranslation"
        :show-line-romanization="settings.lyric.amllShowLineRomanization"
        :show-word-romanization="settings.lyric.amllShowWordRomanization"
        @seek="handleLyricSeek($event)"
      />
      <AndroidMainLyricHost
        v-else-if="lyricMounted && hasLyric && lyricSurface === 'native'"
        ref="lyricRef"
        :lyric-lines="media.parsedLyric"
        :initial-time="initialLyricTimeMs"
        :time-offset-ms="status.lyricOffsetMs"
        :playing="status.isPlaying"
        :visible="visible && !playerOverlayOpen && !status.commentsOpen"
        :interactive="visible && interactive && !status.commentsOpen"
        :font-weight="settings.lyric.fontWeight"
        :font-family="settings.lyric.fontFamily"
        :align-position="settings.lyric.alignPosition"
        :word-fade-width="settings.lyric.wordFadeWidth"
        :spring-config="springConfig"
        :inactive-alpha="settings.lyric.inactiveAlpha"
        :hide-passed-lines="settings.lyric.hidePassedLines"
        :enable-blur="settings.lyric.enableBlur"
        :enable-word-highlight="settings.lyric.enableWordHighlight"
        :enable-float-animation="settings.lyric.enableFloatAnimation"
        :enable-emphasize-effect="settings.lyric.enableEmphasizeEffect"
        :auto-font-size="settings.lyric.adaptiveFontSize"
        :show-translation="settings.lyric.showTranslation"
        :show-romanization="settings.lyric.showRomanization"
        :enable-hdr="settings.lyric.enableHdr"
        :adaptive-color="settings.lyric.adaptiveColor"
        :unlock-fps-limit="settings.system.androidLyric.unlockFpsLimit"
        :render-mode="androidLyricRenderMode"
        :bottom-exclusion-height-px="0"
        :lock-anchor-height="lockAnchorHeight"
        @seek="handleLyricSeek($event)"
      />
      <Lyrics
        v-else-if="lyricMounted && hasLyric"
        ref="lyricRef"
        :lyric-lines="media.parsedLyric"
        :initial-time="initialLyricTimeMs"
        :playing="status.isPlaying"
        :align-position="settings.lyric.alignPosition"
        :word-fade-width="settings.lyric.wordFadeWidth"
        :spring-config="springConfig"
        :inactive-alpha="settings.lyric.inactiveAlpha"
        :hide-passed-lines="settings.lyric.hidePassedLines"
        :enable-blur="settings.lyric.enableBlur"
        :enable-word-highlight="settings.lyric.enableWordHighlight"
        :enable-float-animation="settings.lyric.enableFloatAnimation"
        :enable-emphasize-effect="settings.lyric.enableEmphasizeEffect"
        :show-translation="settings.lyric.showTranslation"
        :show-romanization="settings.lyric.showRomanization"
        :enable-hdr="settings.lyric.enableHdr"
        @ready="onReady"
        @seek="handleLyricSeek($event)"
      />
      <div
        v-else-if="lyricMounted"
        class="w-full h-full flex items-center justify-center text-cover/30"
      >
        暂无歌词
      </div>
    </div>
  </div>
</template>

<style scoped>
.lyric-area {
  filter: drop-shadow(0px 4px 6px rgba(0, 0, 0, 0.2));
  mask: linear-gradient(
    180deg,
    hsla(0, 0%, 100%, 0) 0,
    hsla(0, 0%, 100%, 0.6) 5%,
    #fff 10%,
    #fff 75%,
    hsla(0, 0%, 100%, 0.6) 85%,
    hsla(0, 0%, 100%, 0)
  );
}
</style>
