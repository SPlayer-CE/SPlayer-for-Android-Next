<script setup lang="ts">
import type { Component } from "vue";
import type { PlayerLayout } from "@/types/settings";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useImmersiveMode } from "@/composables/useImmersiveMode";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useScreenWakeLock } from "@/composables/useScreenWakeLock";
import { useMobileCardTransition } from "@/composables/useDragOpenPlayer";
import {
  fullPlayerReady,
  playerTransitionActive,
  switchPlayerLayout,
} from "@/services/playerTransition";
import { isAndroid } from "@/services/bridge";
import { fullPlayerContextKey } from "./context";
import "./phone-landscape.css";
import FullPlayerMobile from "./FullPlayerMobile.vue";
import AmMobilePlayer from "./AmMobilePlayer.vue";
import ClassicLayout from "./layouts/standard/ClassicLayout.vue";
import FullCoverLayout from "./layouts/standard/FullCoverLayout.vue";
import FullLyricLayout from "./layouts/standard/FullLyricLayout.vue";
import AppleLayout from "./layouts/apple/AppleLayout.vue";

/** 布局设置与布局组件的对应关系 */
const LAYOUTS: Record<PlayerLayout, Component> = {
  classic: ClassicLayout,
  fullCover: FullCoverLayout,
  fullLyric: FullLyricLayout,
  apple: AppleLayout,
};

const status = useStatusStore();
const settings = useSettingsStore();
const { isPlaying, isPlayerExpanded } = storeToRefs(status);

/** 响应式布局：Android 平板横屏与 PC 走上游布局，手机竖屏走自有卡片式布局 */
const {
  useMobileLayout: responsiveUseMobileLayout,
  isCompactMobilePlayer,
  isPhoneLandscape,
} = useResponsiveLayout();

/**
 * 是否使用手机竖屏专属布局。
 *
 * 手机竖屏用 FullPlayerMobile 的卡片式 UI（窄屏定制）；
 * 手机横屏改用上游那套 classic/fullCover/fullLyric/apple 布局，
 * 横屏空间足够宽，上游布局的层次与信息密度在此更合适。
 */
const useMobileLayout = computed(() => responsiveUseMobileLayout.value && !isPhoneLandscape.value);

/** AM 界面下手机/平板竖屏且布局为 apple 时，默认使用 AM 风格竖屏播放器页 */
const useAmMobilePlayer = computed(
  () =>
    useMobileLayout.value &&
    isAndroid &&
    settings.appearance.mobileUiStyle === "am" &&
    layout.value === "apple",
);

/** 移动端卡片进出场动画钩子（仅 compact 竖屏布局写内联） */
const { onEnter: onMobileCardEnter, onLeave: onMobileCardLeave } =
  useMobileCardTransition(isCompactMobilePlayer);

const {
  immersive,
  armIdle,
  onPlayerMouseEnter,
  onPlayerMouseLeave,
  onMainMove,
  onBarEnter,
  onBarLeave,
  tapRestoreEnabled,
  tapRestoreShield,
  onTapRestore,
} = useImmersiveMode(isPlayerExpanded);

/** 平板模式手动隐藏播放页元信息（顶/底栏），轻触屏幕恢复 */
const manualHidden = ref(false);
/** 轻触恢复：同时清除手动隐藏与自动沉浸 */
const onManualTapRestore = (e: Event): void => {
  manualHidden.value = false;
  onTapRestore(e);
};

const lyricMounted = ref(false);
const lyricReady = ref(false);
const contentPrepared = ref(false);
const playerVisible = ref(false);
const visualizerMounted = ref(false);
let visualizerIdle = 0;
const visibility = useDocumentVisibility();

const contentActive = computed(
  () => isPlayerExpanded.value && contentPrepared.value && visibility.value === "visible",
);

/** 实际渲染的布局，与设置解耦以便在切换前截取旧快照 */
const layout = ref(settings.player.layout);
watch(
  () => settings.player.layout,
  (value) => switchPlayerLayout(() => (layout.value = value)),
  { flush: "sync" },
);

/** 歌词页是否正在展示：手机竖屏看当前页签，桌面端看歌词开关（全屏歌词布局常驻） */
const lyricPageActive = computed(() => {
  if (!isPlayerExpanded.value) return false;
  if (useMobileLayout.value) return status.mobileFullPlayerPage === "lyric";
  if (layout.value === "fullLyric") return true;
  return status.showLyric;
});

// 歌词页停留期间保持屏幕常亮，避免用户跟唱时息屏
useScreenWakeLock(lyricPageActive);

// 共享元素过渡在回调里等待该信号截取全屏封面；缺失会让展开过渡挂起、播放详情长时间无响应
watch(
  isPlayerExpanded,
  (expanded) => {
    if (expanded) {
      void nextTick(() => {
        if (isPlayerExpanded.value) fullPlayerReady.value = true;
      });
      return;
    }
    fullPlayerReady.value = false;
  },
  { immediate: true },
);

/** 歌词首帧就绪后在空闲时段创建可视化，避免布局测量与初始化争抢一帧 */
const scheduleVisualizers = (): void => {
  if (
    visualizerIdle ||
    visualizerMounted.value ||
    playerTransitionActive.value ||
    !isPlayerExpanded.value ||
    visibility.value !== "visible"
  ) {
    return;
  }
  visualizerIdle = requestIdleCallback(
    () => {
      visualizerIdle = 0;
      if (
        isPlayerExpanded.value &&
        !playerTransitionActive.value &&
        visibility.value === "visible"
      ) {
        visualizerMounted.value = true;
      }
    },
    { timeout: 500 },
  );
};

/** 歌词完成首次布局后安排可视化初始化 */
const onLyricReady = (): void => {
  if (!isPlayerExpanded.value) return;
  lyricReady.value = true;
  scheduleVisualizers();
};

watch(visibility, (value) => {
  if (value === "visible" && lyricReady.value) scheduleVisualizers();
});

/** 每次展开只初始化一次歌词，复用已挂载内容处理快速收起再展开 */
const preparePlayerContent = (): void => {
  if (contentPrepared.value) return;
  contentPrepared.value = true;
  lyricMounted.value = true;
  nextTick(() => {
    if (isPlayerExpanded.value && lyricReady.value) scheduleVisualizers();
  });
};

/** 展开前仅显示静态背景与封面 */
const onBeforeEnter = (): void => {
  playerVisible.value = true;
  contentPrepared.value = false;
};

/** 普通过渡完成后准备内容，共享过渡由快照结束驱动 */
const onAfterEnter = (): void => {
  if (!isPlayerExpanded.value || playerTransitionActive.value) return;
  preparePlayerContent();
};

watch(
  playerTransitionActive,
  (active, previous, onCleanup) => {
    if (active || !previous || !isPlayerExpanded.value) return;
    // 动画结束后再加载歌词引擎，避免解析抢占动画帧
    const idle = requestIdleCallback(
      () => {
        if (!playerTransitionActive.value && isPlayerExpanded.value) preparePlayerContent();
      },
      { timeout: 300 },
    );
    onCleanup(() => cancelIdleCallback(idle));
  },
  { immediate: true },
);

/** 收起前取消可视化初始化，歌词随 contentActive 冻结 */
const onBeforeLeave = (): void => {
  cancelIdleCallback(visualizerIdle);
  visualizerIdle = 0;
};

/** 收起结束后卸载歌词与可视化 */
const onAfterLeave = (): void => {
  playerVisible.value = false;
  lyricMounted.value = false;
  lyricReady.value = false;
  visualizerMounted.value = false;
};

onBeforeUnmount(() => cancelIdleCallback(visualizerIdle));

const collapse = (): void => {
  status.fullQueueOpen = false;
  isPlayerExpanded.value = false;
};

/** Android 下滑手势关闭全屏播放器（仅非手机布局） */
const SWIPE_THRESHOLD = 80;
let touchStartY = 0;
let touchStartX = 0;
/** 歌词、播放列表和横屏下可滚动的歌曲信息、操作区自行处理手势。 */
let touchInScrollArea = false;

const onTouchStart = (e: TouchEvent): void => {
  if (!isAndroid || useMobileLayout.value) return;
  const touch = e.touches[0];
  touchStartY = touch.clientY;
  touchStartX = touch.clientX;
  const target = e.target as HTMLElement;
  const panel = isPhoneLandscape.value
    ? target.closest<HTMLElement>("[data-player-track-info], [data-player-lyric-actions]")
    : null;
  touchInScrollArea =
    (!!panel && panel.scrollHeight > panel.clientHeight) ||
    !!target.closest(
      '[data-player-queue], [data-player-layout="lyric"], .lp-root, .amll-lyrics-container, .lyric-body, .android-main-lyric-host',
    );
};

const onTouchEnd = (e: TouchEvent): void => {
  if (!isAndroid || useMobileLayout.value) return;
  if (touchInScrollArea) return;
  const touch = e.changedTouches[0];
  const deltaY = touch.clientY - touchStartY;
  const deltaX = Math.abs(touch.clientX - touchStartX);
  // 下滑超过阈值且水平偏移较小时关闭
  if (deltaY > SWIPE_THRESHOLD && deltaX < deltaY) {
    collapse();
  }
};

provide(fullPlayerContextKey, {
  // 手动隐藏与自动沉浸对布局等效：两者任一开启时顶/底栏淡出（AM 竖屏播放器控制栏常驻不淡出）
  immersive: computed(() => !useAmMobilePlayer.value && (immersive.value || manualHidden.value)),
  lyricMounted,
  contentActive,
  onLyricReady,
  onBarEnter,
  onBarLeave,
  onHideBars: () => {
    manualHidden.value = true;
  },
});
</script>

<template>
  <Teleport to="#app">
    <Transition
      :css="!isCompactMobilePlayer && !playerTransitionActive"
      mode="out-in"
      enter-active-class="transition-transform duration-500 ease-[cubic-bezier(0.7,0,0.3,1)]"
      leave-active-class="transition-transform duration-500 ease-[cubic-bezier(0.7,0,0.3,1)]"
      enter-from-class="translate-y-full"
      leave-to-class="translate-y-full"
      @after-enter="onAfterEnter"
      @before-enter="onBeforeEnter"
      @before-leave="onBeforeLeave"
      @after-leave="onAfterLeave"
      @enter="onMobileCardEnter"
      @leave="onMobileCardLeave"
    >
      <div
        v-if="isPlayerExpanded"
        :class="[
          'player-panel full-player fixed inset-0 z-200 bg-surface overflow-hidden text-cover',
          useMobileLayout ? 'mobile-full-player' : '',
          isPhoneLandscape ? 'phone-landscape-layout' : '',
          isPhoneLandscape ? `is-layout-${layout}` : '',
          immersive || tapRestoreShield ? 'cursor-none [&_*]:!cursor-none' : '',
        ]"
        :style="[
          {
            '--lp-color': 'rgb(var(--s-cover))',
            '--tablet-lyric-padding-x': `${settings.lyric.landscapeLyricPaddingX}px`,
          },
          useMobileLayout ? { backgroundColor: 'rgb(var(--s-surface))' } : {},
        ]"
        @mouseenter="onPlayerMouseEnter"
        @mouseleave="onPlayerMouseLeave"
        @mousemove="onMainMove"
        @touchstart.passive="
          onTouchStart($event);
          armIdle();
        "
        @touchend.passive="onTouchEnd"
      >
        <!-- 背景 -->
        <PlayerBackground />

        <!-- 平板触摸恢复拦截层：bars 隐藏时覆盖全屏，首次触摸恢复 UI -->
        <div
          v-if="
            tapRestoreEnabled &&
            !useAmMobilePlayer &&
            (immersive || tapRestoreShield || manualHidden)
          "
          class="absolute inset-0 z-[250] cursor-default"
          @pointerdown="onManualTapRestore"
        />

        <!-- AM 界面默认竖屏播放器 -->
        <AmMobilePlayer v-if="useAmMobilePlayer" />

        <!-- 移动端全屏布局 -->
        <FullPlayerMobile v-else-if="useMobileLayout" @collapse="collapse" />

        <!-- 平板横屏 / PC 布局：跟随布局设置 -->
        <template v-else>
          <BottomSpectrum
            v-if="isPlayerExpanded && visualizerMounted && settings.player.enableSpectrum"
            :show="isPlaying && (immersive || manualHidden)"
          />
          <component :is="LAYOUTS[layout]" />
        </template>
      </div>
    </Transition>
  </Teleport>
</template>
