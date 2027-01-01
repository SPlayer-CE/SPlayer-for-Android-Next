<script setup lang="ts">
import { playbackPointers } from "@/components/player/playbackPointers";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { CSSProperties } from "vue";
import { useSwipe } from "@vueuse/core";
import type { AndroidLyricRenderMode } from "@shared/types/settings";
import type { PlayerLayout } from "@/types/settings";
import { PLAYER_LAYOUT_OPTIONS } from "./shared/playerLayouts";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useFavorite } from "@/composables/useFavorite";
import { usePlaylistPicker } from "@/composables/usePlaylistPicker";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import * as player from "@/core/player";
import { formatTime } from "@/utils/time";
import { usePlaybackQuality } from "@/components/player/usePlaybackQuality";
import { getValidArtists } from "@shared/utils/track";
import { isAndroid, isAndroidNative, isAndroidPreview, resolveCoverUrl } from "@/services/bridge";

import PlayerCover from "./PlayerCover.vue";
import PlayerData from "./PlayerData.vue";
import AndroidMainLyricHost from "./AndroidMainLyricHost.vue";
import AMLLLyrics from "@/components/player/Lyrics/AMLLLyrics.vue";
import WavySeekBar from "@/components/ui/WavySeekBar.vue";
import QuickActionsMenu from "@/components/player/QuickActionsMenu.vue";
import OrientationOverlay from "./OrientationOverlay.vue";
import BottomSpectrum from "./BottomSpectrum.vue";
import QueuePanel from "./QueuePanel.vue";
import QualityControl from "@/components/player/QualityControl.vue";
import { usePlaybackTime } from "@/composables/usePlaybackTime";
import { useOrientationTransition } from "@/composables/useOrientationTransition";
import { useTogetherEnabled } from "@/composables/useTogetherDialog";
import { useTogetherPresence } from "@/composables/useTogetherPresence";
import { getCurrentTime } from "@/services/playback";
import { queueLength } from "@/stores/queue";
import IconFavorite from "~icons/material-symbols/favorite-rounded";
import IconFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";
import IconLucideFullscreen from "~icons/lucide/fullscreen";
import IconLucideMinimize from "~icons/lucide/minimize";
import IconLucideLayoutTemplate from "~icons/lucide/layout-template";
import IconLucideChevronDown from "~icons/lucide/chevron-down";
import IconLucideEyeOff from "~icons/lucide/eye-off";
import IconLucideTextQuote from "~icons/lucide/text-quote";
import IconLucideUser from "~icons/lucide/user";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideMessageCircle from "~icons/lucide/message-circle";
import IconLucideVolume1 from "~icons/lucide/volume-1";
import IconLucideVolume2 from "~icons/lucide/volume-2";
import IconLucideVolumeX from "~icons/lucide/volume-x";
import IconLucideListPlus from "~icons/lucide/list-plus";
import PlaylistPickerDialog from "@/components/modals/PlaylistPickerDialog.vue";

type MobilePageType = "info" | "lyric";

const emit = defineEmits<{
  (e: "collapse"): void;
}>();

const { t } = useI18n();
const media = useMediaStore();
const status = useStatusStore();
const settings = useSettingsStore();
const fav = useFavorite();
const {
  open: pickerOpen,
  tracks: pickerTracks,
  mode: pickerMode,
  openPicker,
} = usePlaylistPicker();
const { isAndroidTablet, isAndroidPhone, isPortrait, isPhoneLandscape, height } =
  useResponsiveLayout();
const togetherEnabled = useTogetherEnabled();
const { active: togetherActive } = useTogetherPresence();
/** 全屏播放页的一起听头像：竖屏与横屏四套布局共用同一开关 */
const showTogetherFull = computed(
  () =>
    togetherEnabled.value && togetherActive.value && settings.player.togetherAvatarsInFullPlayer,
);

const {
  isPlaying,
  isLoading,
  position,
  duration,
  repeatMode,
  shuffleMode,
  heartMode,
  fmMode,
  showLyric,
} = storeToRefs(status);

const mobileStart = ref<HTMLElement | null>(null);
const infoCoverRef = ref<HTMLElement | null>(null);
const infoSongDataRef = ref<HTMLElement | null>(null);
/** PlayerData 实例：Hero 文案层取「标题顶 → 歌手底」并集矩形用 */
const infoPlayerDataRef = ref<InstanceType<typeof PlayerData> | null>(null);
const lyricCoverRef = ref<HTMLElement | null>(null);
const lyricTitleBlockRef = ref<HTMLElement | null>(null);

const pageTransitionDisabled = ref(false);
const savedPageType = ref<MobilePageType>(status.mobileFullPlayerPage);
const DIRECTION_LOCK_TOLERANCE = 8;
/** Hero 文案专用过渡：仅跑合成器 transform，避免 transition: all 引起几何布局抖动 */
const HERO_TRANSITION = "transform 0.5s cubic-bezier(0.25, 1, 0.5, 1)";
/** Hero 封面专用过渡：同步过渡 transform、圆角与缩放补偿后的阴影，消除落地交接时的底部阴影跳变 */
const HERO_COVER_TRANSITION =
  "transform 0.5s cubic-bezier(0.25, 1, 0.5, 1), border-radius 0.5s cubic-bezier(0.25, 1, 0.5, 1), box-shadow 0.5s cubic-bezier(0.25, 1, 0.5, 1)";

interface HeroShadowSpec {
  y: number;
  blur: number;
  spread: number;
  alpha: number;
}

const HERO_LYRIC_COVER_SHADOW: HeroShadowSpec = { y: 8, blur: 24, spread: 0, alpha: 0.18 };
const getInfoCoverShadow = (playing: boolean): HeroShadowSpec =>
  playing ? { y: 0, blur: 20, spread: 10, alpha: 0.1 } : { y: 0, blur: 18, spread: 9, alpha: 0.1 };
const interpolateHeroShadow = (
  from: HeroShadowSpec,
  to: HeroShadowSpec,
  t: number,
): HeroShadowSpec => ({
  y: from.y + (to.y - from.y) * t,
  blur: from.blur + (to.blur - from.blur) * t,
  spread: from.spread + (to.spread - from.spread) * t,
  alpha: from.alpha + (to.alpha - from.alpha) * t,
});
const HERO_TRANSITION_DURATION_MS = 560;
const validArtists = computed(() => getValidArtists(media.track?.artists));

const hasLyric = computed(() => media.parsedLyric.length > 0 || media.lyricLoading);
const pageTypes = computed<MobilePageType[]>(() => (hasLyric.value ? ["info", "lyric"] : ["info"]));
const totalPages = computed(() => pageTypes.value.length);
const pageIndex = ref(Math.max(0, pageTypes.value.indexOf(savedPageType.value)));
const isPadPortrait = computed(() => isAndroidTablet.value && isPortrait.value);
const enableWordBlockSegmentation = computed(() => isAndroidPhone.value && isPortrait.value);
/** 歌词底部排除区高度：与 .lyric-floating-controls 使用同一尺寸，避免底栏区域和歌词预留高度脱节。 */
const lyricBottomExclusionPx = computed(() => Math.max(260, Math.min(320, height.value * 0.3)));
const { currentLevel: qualityLevel } = usePlaybackQuality(computed(() => media.track));
const hasTrack = computed(() => Boolean(media.track));
const volumePercent = computed(() => Math.round(status.volume * 100));
const landscapeQueueBadgeText = computed(() =>
  queueLength.value > 999 ? "999+" : String(queueLength.value),
);
const landscapeVolumePopoverOpen = ref(false);
const lastLandscapeVolume = ref(status.volume || 0.7);

/** 横屏播放器布局切换弹层 */
const layoutPopoverOpen = ref(false);
/** 当前播放器布局（横屏按此分流四种形态，竖屏忽略） */
const playerLayout = computed(() => settings.player.layout);

/**
 * 切换横屏播放器布局
 * @param layout - 目标布局
 */
const selectLayout = (layout: PlayerLayout): void => {
  layoutPopoverOpen.value = false;
  settings.player.layout = layout;
};

/** Android 主播放器逐词实现由歌词渲染引擎统一选择。 */
const androidLyricRenderMode = computed<AndroidLyricRenderMode>(() =>
  isAndroid && settings.lyric.engine === "kotlin" ? "kotlin" : "legacy",
);
const usesNativeKotlinLyricClock = computed(
  () => isAndroidNative && androidLyricRenderMode.value === "kotlin",
);

/** 横屏切换动画协调器 */
const {
  phase: orientationPhase,
  isImmersiveLandscape,
  enter: enterImmersiveLandscape,
  exit: exitImmersiveLandscape,
  registerLandscapeCover,
} = useOrientationTransition();

/** 横屏封面元素 ref，供 Hero 揭幕测量目标位置 */
const landscapeCoverRef = ref<HTMLElement | null>(null);

/** 仅 Android 物理手机竖屏时允许主动进入沉浸式横屏 */
const canEnterImmersive = computed(() => isAndroidPhone.value && isPortrait.value);
/** 手机横屏始终提供退出入口，避免状态滞后时无法回到竖屏 */
const canExitLandscape = computed(() => isAndroidPhone.value && isPhoneLandscape.value);

/** 手机横屏手动隐藏播放页元信息（顶栏+底栏），轻触屏幕恢复 */
const uiHidden = ref(false);
const canHideUi = computed(() => isPhoneLandscape.value);
const onHideUi = () => {
  if (canHideUi.value) uiHidden.value = true;
};
const onTapRestoreUi = () => {
  uiHidden.value = false;
};

/** 进入沉浸式横屏 */
const onEnterImmersive = async () => {
  await enterImmersiveLandscape(resolveCoverUrl(media.track?.cover) || "");
};

/** 退出沉浸式横屏 */
const onExitImmersive = async () => {
  await exitImmersiveLandscape(resolveCoverUrl(media.track?.cover) || "");
};

/** 横屏顶栏收起按钮优先恢复竖屏，竖屏时才关闭播放器 */
const onTopBarCollapse = async () => {
  if (canExitLandscape.value || isImmersiveLandscape.value) {
    await onExitImmersive();
    return;
  }
  emit("collapse");
};

/** 切换横屏纯净歌词显隐 */
const toggleLyric = (): void => {
  showLyric.value = !showLyric.value;
};

const setLandscapeVolumeThrottled = useThrottleFn((volume: number): void => {
  player.setVolume(volume);
}, 80);

const onLandscapeVolumeWheel = (event: WheelEvent): void => {
  const delta = event.deltaY < 0 ? 0.05 : -0.05;
  const next = Math.max(0, Math.min(1, status.volume + delta));
  setLandscapeVolumeThrottled(next);
};

const toggleLandscapeMute = (): void => {
  if (status.volume > 0) {
    lastLandscapeVolume.value = status.volume;
    player.setVolume(0);
  } else {
    player.setVolume(lastLandscapeVolume.value || 0.7);
  }
};

const currentPageType = computed<MobilePageType>(() => pageTypes.value[pageIndex.value] ?? "info");
const lyricRendererVisible = computed(
  () => isPhoneLandscape.value || currentPageType.value === "lyric",
);
const lyricRendererInteractive = computed(
  () =>
    lyricRendererVisible.value &&
    !status.fullQueueOpen &&
    !heroTransitionActive.value &&
    !uiHidden.value,
);
const isPhonePortraitLyricOpen = computed(
  () => !isPhoneLandscape.value && currentPageType.value === "lyric",
);
const heroTransitionActive = ref(false);
const heroTransitionDirection = ref<"open" | "close">("open");
const heroArtistTransitionEnabled = ref(false);
/** Hero 文案层当前状态：info = 信息页大标题居中，lyric = 歌词页小标题左对齐 */
const heroSongState = ref<"info" | "lyric">("lyric");
const heroCoverStyle = ref<CSSProperties>({});
const heroTitleStyle = ref<CSSProperties>({});
const heroArtistStyle = ref<CSSProperties>({});
/** 信息页元信息行（Hero 不飞行的注释/标签/专辑/播放来源行）显隐：歌词页停留期间保持隐藏 */
const infoMetaVisible = ref(currentPageType.value !== "lyric");
const pendingLyricControlsReveal = ref(false);
const heroLayerRef = ref<HTMLElement | null>(null);
const heroCoverLayerRef = ref<HTMLElement | null>(null);
const heroTitleRef = ref<HTMLElement | null>(null);
const heroArtistRef = ref<HTMLElement | null>(null);
const heroArtistIconRef = ref<HTMLElement | null>(null);
const lyricTitleRef = ref<HTMLElement | null>(null);
const lyricArtistRef = ref<HTMLElement | null>(null);
let heroTransitionTimer = 0;
let heroTransitionFrame = 0;

/**
 * 将 getBoundingClientRect() 的视口坐标换算回 Hero 容器的未缩放局部坐标系。
 * Android 端 #app 默认带有 transform: scale(0.9)（以及用户页面缩放），
 * 若直接使用视口缩放后的矩形写入 #app 内部浮层，会导致二次缩放而产生位置左上偏移、
 * 双封面错位重影，以及标题/歌手宽度被缩窄 10% 提前截断为省略号并在落地瞬间跳变。
 */
const toHeroLocalRect = (rect: DOMRect | null | undefined): DOMRect | undefined => {
  const host = heroLayerRef.value ?? mobileStart.value;
  if (!rect || !host) return rect ?? undefined;
  const hostRect = host.getBoundingClientRect();
  const sx = host.offsetWidth > 0 && hostRect.width > 0 ? hostRect.width / host.offsetWidth : 1;
  const sy = host.offsetHeight > 0 && hostRect.height > 0 ? hostRect.height / host.offsetHeight : 1;
  return new DOMRect(
    (rect.left - hostRect.left) / sx,
    (rect.top - hostRect.top) / sy,
    rect.width / sx,
    rect.height / sy,
  );
};

const getHeroStyle = (rect: DOMRect, transition = "none"): CSSProperties => ({
  position: "absolute",
  left: `${rect.left}px`,
  top: `${rect.top}px`,
  width: `${rect.width}px`,
  height: `${rect.height}px`,
  transition,
});

const getHeroFlightStyles = (
  sourceRect: DOMRect,
  targetRect: DOMRect,
  options: {
    transition: string;
    sourceRadius?: number;
    targetRadius?: number;
    sourceShadow?: HeroShadowSpec;
    targetShadow?: HeroShadowSpec;
    proportional?: boolean;
    baseHeight?: number;
    layoutWidth?: number;
  },
): { init: CSSProperties; flight: CSSProperties } => {
  const {
    transition,
    sourceRadius = 0,
    targetRadius = 0,
    sourceShadow,
    targetShadow,
    proportional = false,
    baseHeight,
    layoutWidth,
  } = options;
  const anchorRect = sourceRect.height >= targetRect.height ? sourceRect : targetRect;
  const resolvedHeight =
    proportional && baseHeight && baseHeight > 0 ? baseHeight : anchorRect.height;
  const resolvedWidth = layoutWidth ?? anchorRect.width;
  const layoutRect = new DOMRect(anchorRect.x, anchorRect.y, resolvedWidth, resolvedHeight);
  const toStyle = (
    rect: DOMRect,
    radius: number,
    shadow: HeroShadowSpec | undefined,
    trans: string,
  ): CSSProperties => {
    const scaleY = rect.height / layoutRect.height;
    const scaleX = proportional ? scaleY : rect.width / layoutRect.width;
    const dx = rect.left - layoutRect.left;
    const dy = rect.top - layoutRect.top;
    return {
      ...getHeroStyle(layoutRect, trans),
      borderRadius: radius ? `${radius / scaleX}px` : undefined,
      boxShadow: shadow
        ? `0 ${shadow.y / scaleX}px ${shadow.blur / scaleX}px ${shadow.spread / scaleX}px rgba(0, 0, 0, ${shadow.alpha})`
        : undefined,
      transformOrigin: "0 0",
      transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})`,
    };
  };
  return {
    init: toStyle(sourceRect, sourceRadius, sourceShadow, "none"),
    flight: toStyle(targetRect, targetRadius, targetShadow, transition),
  };
};

/**
 * 计算 Hero 标题与歌手在未缩放基准字号下的安全可用宽度：
 * 既避免紧贴文本实测宽度引发亚像素截断省略号，又确保长文本不会越过信息页右边距或歌词页收藏按钮。
 */
const resolveHeroTextFlightMetrics = (
  infoTitleRect: DOMRect,
  infoArtistRect: DOMRect,
  lyricTitleRect: DOMRect,
  lyricArtistRect: DOMRect,
): {
  titleBaseHeight: number;
  titleLayoutWidth: number;
  artistBaseHeight: number;
  artistLayoutWidth: number;
} => {
  const infoSongDataRect = toHeroLocalRect(infoSongDataRef.value?.getBoundingClientRect());
  const lyricBlockRect = toHeroLocalRect(lyricTitleBlockRef.value?.getBoundingClientRect());
  const iconOffset = heroArtistIconRef.value?.offsetWidth ?? 0;

  const titleBaseHeight = infoTitleRect.height;
  const titleLyricScale = titleBaseHeight > 0 ? lyricTitleRect.height / titleBaseHeight : 1;
  const titleInfoMaxWidth = infoSongDataRect
    ? infoSongDataRect.right - infoTitleRect.left
    : infoTitleRect.width;
  const titleLyricMaxWidth =
    lyricBlockRect && titleLyricScale > 0
      ? lyricBlockRect.width / titleLyricScale
      : infoTitleRect.width;
  const titleLayoutWidth = Math.min(titleInfoMaxWidth, titleLyricMaxWidth);

  const artistBaseHeight = infoArtistRect.height;
  const artistLyricScale = artistBaseHeight > 0 ? lyricArtistRect.height / artistBaseHeight : 1;
  const artistInfoMaxWidth = infoSongDataRect
    ? infoSongDataRect.right - infoArtistRect.left
    : infoArtistRect.width;
  const artistLyricMaxWidth =
    lyricBlockRect && artistLyricScale > 0
      ? lyricBlockRect.width / artistLyricScale + iconOffset
      : infoArtistRect.width;
  const artistLayoutWidth = Math.min(artistInfoMaxWidth, artistLyricMaxWidth);

  return {
    titleBaseHeight,
    titleLayoutWidth,
    artistBaseHeight,
    artistLayoutWidth,
  };
};

const clearHeroTransitionFrame = (): void => {
  if (!heroTransitionFrame) return;
  cancelAnimationFrame(heroTransitionFrame);
  heroTransitionFrame = 0;
};

const scheduleHeroTransitionFrame = (callback: () => void): void => {
  clearHeroTransitionFrame();
  heroTransitionFrame = requestAnimationFrame(() => {
    heroTransitionFrame = 0;
    callback();
  });
};

onBeforeUnmount(() => {
  window.clearTimeout(heroTransitionTimer);
  clearHeroTransitionFrame();
});

const getVisibleCoverRect = (containerEl: HTMLElement | null): DOMRect | undefined => {
  const coverEl = containerEl?.firstElementChild as HTMLElement | null;
  return toHeroLocalRect(coverEl?.getBoundingClientRect() ?? containerEl?.getBoundingClientRect());
};

const getActiveHeroRect = (
  heroEl: HTMLElement | null,
  fallbackRectResolver: () => DOMRect | undefined,
): DOMRect | undefined => {
  if (heroTransitionActive.value) {
    const activeRect = toHeroLocalRect(heroEl?.getBoundingClientRect());
    if (activeRect) return activeRect;
  }
  return fallbackRectResolver();
};

const finishHeroTransition = (): void => {
  window.clearTimeout(heroTransitionTimer);
  heroTransitionTimer = 0;
  clearHeroTransitionFrame();
  heroTransitionActive.value = false;
  heroArtistTransitionEnabled.value = false;
  if (pendingLyricControlsReveal.value && currentPageType.value === "lyric") {
    scheduleHeroTransitionFrame(showLyricControls);
  }
  pendingLyricControlsReveal.value = false;
};

const openLyricPage = async (): Promise<void> => {
  if (
    !hasLyric.value ||
    (heroTransitionActive.value && heroTransitionDirection.value === "open") ||
    (!heroTransitionActive.value && currentPageType.value === "lyric")
  ) {
    return;
  }
  // 元信息行在整段飞行里淡出：空带随标题/歌手收拢一起消失，不会被瞬间隐藏成硬空洞
  infoMetaVisible.value = false;
  if (settings.reducedMotion) {
    finishHeroTransition();
    pageIndex.value = pageTypes.value.indexOf("lyric");
    showLyricControls();
    return;
  }
  const infoTitleRect = toHeroLocalRect(infoPlayerDataRef.value?.getHeroTitleRect());
  const infoArtistRect = toHeroLocalRect(infoPlayerDataRef.value?.getHeroArtistRect());
  const sourceCoverRect = getActiveHeroRect(heroCoverLayerRef.value, () =>
    getVisibleCoverRect(infoCoverRef.value),
  );
  // 信息页标题/歌手是居中排版，Hero 行得先落在它们的真实横向位置上
  const sourceTitleRect = getActiveHeroRect(heroTitleRef.value, () => infoTitleRect);
  const sourceArtistRect = getActiveHeroRect(heroArtistRef.value, () => infoArtistRect);
  if (
    !sourceCoverRect ||
    !sourceTitleRect ||
    !sourceArtistRect ||
    !infoTitleRect ||
    !infoArtistRect
  ) {
    pageIndex.value = pageTypes.value.indexOf("lyric");
    showLyricControls();
    return;
  }
  // 歌词页常驻在 DOM（仅透明度为 0），终点矩形在切页前测量即可，无需等一次提交
  const targetCoverRect = getVisibleCoverRect(lyricCoverRef.value);
  const targetTitleRect = toHeroLocalRect(lyricTitleRef.value?.getBoundingClientRect());
  const targetArtistRect = toHeroLocalRect(lyricArtistRef.value?.getBoundingClientRect());
  if (!targetCoverRect || !targetTitleRect || !targetArtistRect) {
    pageIndex.value = pageTypes.value.indexOf("lyric");
    showLyricControls();
    return;
  }
  const textMetrics = resolveHeroTextFlightMetrics(
    infoTitleRect,
    infoArtistRect,
    targetTitleRect,
    targetArtistRect,
  );
  pendingLyricControlsReveal.value = true;
  window.clearTimeout(heroTransitionTimer);
  heroTransitionDirection.value = "open";
  const fullInfoCoverRect = getVisibleCoverRect(infoCoverRef.value);
  const infoCoverRadius = isPlaying.value ? 32 : 28.8;
  const infoCoverShadow = getInfoCoverShadow(isPlaying.value);
  const openCoverSpan = (fullInfoCoverRect?.width ?? sourceCoverRect.width) - targetCoverRect.width;
  const openProgressFromLyric =
    openCoverSpan > 1
      ? Math.max(0, Math.min(1, (sourceCoverRect.width - targetCoverRect.width) / openCoverSpan))
      : 1;
  const coverFlight = getHeroFlightStyles(sourceCoverRect, targetCoverRect, {
    transition: HERO_COVER_TRANSITION,
    sourceRadius: 6 + (infoCoverRadius - 6) * openProgressFromLyric,
    targetRadius: 6,
    sourceShadow: interpolateHeroShadow(
      HERO_LYRIC_COVER_SHADOW,
      infoCoverShadow,
      openProgressFromLyric,
    ),
    targetShadow: HERO_LYRIC_COVER_SHADOW,
  });
  const titleFlight = getHeroFlightStyles(sourceTitleRect, targetTitleRect, {
    transition: HERO_TRANSITION,
    proportional: true,
    baseHeight: textMetrics.titleBaseHeight,
    layoutWidth: textMetrics.titleLayoutWidth,
  });
  const artistFlight = getHeroFlightStyles(sourceArtistRect, targetArtistRect, {
    transition: HERO_TRANSITION,
    proportional: true,
    baseHeight: textMetrics.artistBaseHeight,
    layoutWidth: textMetrics.artistLayoutWidth,
  });

  // Hero 首帧必须与切页落在同一次布局里：分两次提交时中间会画出信息页整块元信息
  //（标题跑马灯还在滚动），即转场开始处看到的残留
  const wasHeroActive = heroTransitionActive.value;
  if (!wasHeroActive) {
    heroArtistTransitionEnabled.value = false;
    heroSongState.value = "info";
  }
  heroTransitionActive.value = true;
  heroCoverStyle.value = coverFlight.init;
  heroTitleStyle.value = titleFlight.init;
  heroArtistStyle.value = artistFlight.init;
  pageIndex.value = pageTypes.value.indexOf("lyric");
  showLyricControls();
  await nextTick();
  // 强制一次同步样式解析，让 init 成为过渡基线，否则 RAF 内直接写成 flight 不会触发过渡
  heroCoverLayerRef.value?.getBoundingClientRect();
  heroTitleRef.value?.getBoundingClientRect();
  heroArtistRef.value?.getBoundingClientRect();
  scheduleHeroTransitionFrame(() => {
    heroArtistTransitionEnabled.value = true;
    heroSongState.value = "lyric";
    heroCoverStyle.value = coverFlight.flight;
    heroTitleStyle.value = titleFlight.flight;
    heroArtistStyle.value = artistFlight.flight;
  });
  heroTransitionTimer = window.setTimeout(finishHeroTransition, HERO_TRANSITION_DURATION_MS);
};

const closeLyricPage = async (): Promise<void> => {
  if (
    (heroTransitionActive.value && heroTransitionDirection.value === "close") ||
    (!heroTransitionActive.value && currentPageType.value !== "lyric")
  ) {
    return;
  }
  if (settings.reducedMotion) {
    infoMetaVisible.value = true;
    hideLyricControls();
    pageIndex.value = pageTypes.value.indexOf("info");
    finishHeroTransition();
    return;
  }
  const lyricTitleLocalRect = toHeroLocalRect(lyricTitleRef.value?.getBoundingClientRect());
  const lyricArtistLocalRect = toHeroLocalRect(lyricArtistRef.value?.getBoundingClientRect());
  const sourceCoverRect = getActiveHeroRect(heroCoverLayerRef.value, () =>
    getVisibleCoverRect(lyricCoverRef.value),
  );
  // 上一段 Hero 仍在飞行时从它当前的实时位置接续
  const sourceTitleRect = getActiveHeroRect(heroTitleRef.value, () => lyricTitleLocalRect);
  const sourceArtistRect = getActiveHeroRect(heroArtistRef.value, () => lyricArtistLocalRect);
  if (
    !sourceCoverRect ||
    !sourceTitleRect ||
    !sourceArtistRect ||
    !lyricTitleLocalRect ||
    !lyricArtistLocalRect
  ) {
    infoMetaVisible.value = true;
    finishHeroTransition();
    pageIndex.value = pageTypes.value.indexOf("info");
    return;
  }

  // 歌词页常驻在 DOM（仅透明度为 0），终点矩形在切页前测量即可，无需等一次提交。
  // 但信息页此刻仍带着 .lyric-sheet-open 的 16px 上移位移，而 Hero 飞行期该位移会被归零，
  // 直接量到的终点整体偏高：先换算到局部坐标再扣除 infoPageShiftY，确保同一坐标系下零偏差。
  const infoPageEl = infoCoverRef.value?.closest<HTMLElement>(".info-page");
  const infoPageTransform = infoPageEl ? getComputedStyle(infoPageEl).transform : "none";
  const infoPageShiftY =
    !infoPageTransform || infoPageTransform === "none"
      ? 0
      : new DOMMatrixReadOnly(infoPageTransform).m42;
  const toRestRect = (rect: DOMRect | null | undefined): DOMRect | undefined => {
    const localRect = toHeroLocalRect(rect);
    if (!localRect || infoPageShiftY === 0) return localRect;
    return new DOMRect(
      localRect.x,
      localRect.y - infoPageShiftY,
      localRect.width,
      localRect.height,
    );
  };
  const targetCoverRect =
    infoPageShiftY === 0
      ? getVisibleCoverRect(infoCoverRef.value)
      : (() => {
          const rect = getVisibleCoverRect(infoCoverRef.value);
          return rect
            ? new DOMRect(rect.x, rect.y - infoPageShiftY, rect.width, rect.height)
            : undefined;
        })();
  // 信息页标题/歌手居中排版，返程末帧必须回到它们各自的真实横向位置
  const targetTitleRect = toRestRect(infoPlayerDataRef.value?.getHeroTitleRect());
  const targetArtistRect = toRestRect(infoPlayerDataRef.value?.getHeroArtistRect());
  window.clearTimeout(heroTransitionTimer);
  heroTransitionDirection.value = "close";
  pendingLyricControlsReveal.value = false;
  hideLyricControls();
  // 元信息行在整段返程里淡入：Hero 落地时信息页已完整，不再出现标题/歌手之间的空带
  infoMetaVisible.value = true;
  if (!targetCoverRect || !targetTitleRect || !targetArtistRect) {
    finishHeroTransition();
    pageIndex.value = pageTypes.value.indexOf("info");
    return;
  }
  const textMetrics = resolveHeroTextFlightMetrics(
    targetTitleRect,
    targetArtistRect,
    lyricTitleLocalRect,
    lyricArtistLocalRect,
  );
  const lyricRestCoverRect = getVisibleCoverRect(lyricCoverRef.value);
  const infoCoverRadius = isPlaying.value ? 32 : 28.8;
  const infoCoverShadow = getInfoCoverShadow(isPlaying.value);
  const closeCoverSpan =
    targetCoverRect.width - (lyricRestCoverRect?.width ?? sourceCoverRect.width);
  const closeProgressFromLyric =
    closeCoverSpan > 1
      ? Math.max(
          0,
          Math.min(
            1,
            (sourceCoverRect.width - (lyricRestCoverRect?.width ?? sourceCoverRect.width)) /
              closeCoverSpan,
          ),
        )
      : 0;
  const coverFlight = getHeroFlightStyles(sourceCoverRect, targetCoverRect, {
    transition: HERO_COVER_TRANSITION,
    sourceRadius: 6 + (infoCoverRadius - 6) * closeProgressFromLyric,
    targetRadius: infoCoverRadius,
    sourceShadow: interpolateHeroShadow(
      HERO_LYRIC_COVER_SHADOW,
      infoCoverShadow,
      closeProgressFromLyric,
    ),
    targetShadow: infoCoverShadow,
  });
  const titleFlight = getHeroFlightStyles(sourceTitleRect, targetTitleRect, {
    transition: HERO_TRANSITION,
    proportional: true,
    baseHeight: textMetrics.titleBaseHeight,
    layoutWidth: textMetrics.titleLayoutWidth,
  });
  const artistFlight = getHeroFlightStyles(sourceArtistRect, targetArtistRect, {
    transition: HERO_TRANSITION,
    proportional: true,
    baseHeight: textMetrics.artistBaseHeight,
    layoutWidth: textMetrics.artistLayoutWidth,
  });

  // Hero 首帧必须与切页落在同一次布局里，否则中间会画出信息页整块元信息（封面 + 标题 + 全部行）
  const wasHeroActive = heroTransitionActive.value;
  if (!wasHeroActive) {
    heroArtistTransitionEnabled.value = false;
    heroSongState.value = "lyric";
  }
  heroTransitionActive.value = true;
  heroCoverStyle.value = coverFlight.init;
  heroTitleStyle.value = titleFlight.init;
  heroArtistStyle.value = artistFlight.init;
  pageIndex.value = pageTypes.value.indexOf("info");
  await nextTick();
  // 强制一次同步样式解析，让 init 成为过渡基线，否则 RAF 内直接写成 flight 不会触发过渡
  heroCoverLayerRef.value?.getBoundingClientRect();
  heroTitleRef.value?.getBoundingClientRect();
  heroArtistRef.value?.getBoundingClientRect();
  scheduleHeroTransitionFrame(() => {
    heroArtistTransitionEnabled.value = true;
    heroSongState.value = "info";
    heroCoverStyle.value = coverFlight.flight;
    heroTitleStyle.value = titleFlight.flight;
    heroArtistStyle.value = artistFlight.flight;
  });
  heroTransitionTimer = window.setTimeout(finishHeroTransition, HERO_TRANSITION_DURATION_MS);
};

watch(currentPageType, (value) => {
  savedPageType.value = value;
  status.mobileFullPlayerPage = value;
});

watch(pageTypes, (types) => {
  if (heroTransitionActive.value) finishHeroTransition();
  const nextIndex = types.indexOf(savedPageType.value);
  const nextPage = types[nextIndex >= 0 ? nextIndex : 0];
  pageTransitionDisabled.value = true;
  pageIndex.value = nextIndex >= 0 ? nextIndex : 0;
  // 这条路径不走 Hero 转场：元信息行随页面归属直接切换，否则停留页会整块停在隐藏态
  infoMetaVisible.value = nextPage !== "lyric";
  window.setTimeout(() => {
    pageTransitionDisabled.value = false;
  }, 80);
});

watch(isPhoneLandscape, (value) => {
  if (!value) status.fullQueueOpen = false;
});

watch(canHideUi, (value) => {
  if (!value) uiHidden.value = false;
});

watch(
  () => status.volume,
  (value) => {
    if (value > 0) lastLandscapeVolume.value = value;
  },
);

/** 横屏封面挂载后注册到状态机，供 Hero 揭幕测量终点位置 */
watch(landscapeCoverRef, (el) => {
  registerLandscapeCover(el);
});

const dragHandleStyle = computed(() => {
  const safeTop = "var(--mobile-safe-top, var(--safe-area-top, 0px))";
  const dragTop = `max(24px, ${safeTop})`;
  if (currentPageType.value === "lyric") {
    return {
      top: dragTop,
      left: "0",
      right: "70px",
      height: `calc(118px + ${safeTop} - ${dragTop})`,
    };
  }
  return {
    top: dragTop,
    left: "0",
    right: "0",
    height: `calc(56px + ${safeTop} + var(--page-zoom-100vh, 100vh) * 0.25 - ${dragTop})`,
  };
});

// contentTransform removed as we use Grid overlap now

const dragHandleRef = ref<HTMLElement | null>(null);
let dragValue = 0;
const CLOSE_THRESHOLD = 120;
const REVEAL_DISTANCE = 480;
const SPRING_TRANSITION =
  "transform 0.32s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1)";
let parentEl: HTMLElement | null = null;
let mainEl: HTMLElement | null = null;
let dragStarted = false;
let rafId = 0;
let pendingDy = 0;

const writeStyles = (dy: number): void => {
  if (parentEl) {
    if (dy <= 0) {
      parentEl.style.transform = "";
    } else {
      const scale = Math.max(0.92, 1 - dy / 2400);
      parentEl.style.transform = `translate3d(0, ${dy}px, 0) scale(${scale})`;
    }
  }
  if (mainEl) {
    if (dy <= 0) {
      mainEl.style.opacity = "";
      mainEl.style.transform = "";
    } else {
      const progress = Math.min(dy / REVEAL_DISTANCE, 1);
      mainEl.style.opacity = String(progress);
      mainEl.style.transform = `scale(${0.9 + progress * 0.1})`;
    }
  }
};

const scheduleFlush = (dy: number): void => {
  pendingDy = dy;
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    writeStyles(pendingDy);
  });
};

const beginDrag = (): void => {
  parentEl = (mobileStart.value?.closest(".full-player") as HTMLElement | null) ?? null;
  mainEl = document.getElementById("main") ?? document.getElementById("main-app-root") ?? null;
  if (parentEl) {
    parentEl.style.transition = "none";
    parentEl.style.willChange = "transform";
    parentEl.style.transformOrigin = "50% 0";
    parentEl.style.borderRadius = "28px";
    parentEl.style.backfaceVisibility = "hidden";
    parentEl.style.backdropFilter = "blur(48px)";
    parentEl.style.contain = "paint";
  }
  if (mainEl) {
    mainEl.style.transition = "none";
    mainEl.style.willChange = "transform, opacity";
  }
};

const clearWillChange = (): void => {
  if (parentEl) parentEl.style.willChange = "";
  if (mainEl) mainEl.style.willChange = "";
};

const resetInlineStyles = (): void => {
  if (parentEl) {
    parentEl.style.transition = "";
    parentEl.style.transform = "";
    parentEl.style.borderRadius = "";
    parentEl.style.transformOrigin = "";
    parentEl.style.willChange = "";
    parentEl.style.backfaceVisibility = "";
    parentEl.style.backdropFilter = "";
    parentEl.style.contain = "";
  }
  if (mainEl) {
    mainEl.style.transition = "";
    mainEl.style.opacity = "";
    mainEl.style.transform = "";
    mainEl.style.willChange = "";
  }
};

const finishCardDrag = (shouldClose: boolean): void => {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  if (shouldClose) {
    if (parentEl) {
      parentEl.style.transition = "";
    }
    if (mainEl) {
      mainEl.style.transition =
        "opacity 0.32s ease, transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)";
      mainEl.style.opacity = "1";
      mainEl.style.transform = "scale(1)";
    }
    emit("collapse");
    window.setTimeout(() => {
      clearWillChange();
      resetInlineStyles();
    }, 400);
  } else {
    if (parentEl) {
      parentEl.style.transition = SPRING_TRANSITION;
      parentEl.style.borderRadius = "";
    }
    if (mainEl) mainEl.style.transition = SPRING_TRANSITION;
    writeStyles(0);
    window.setTimeout(() => {
      clearWillChange();
      resetInlineStyles();
    }, 360);
  }

  dragValue = 0;
};

let dragDirectionLock: "h" | "v" | null = null;

const { lengthX: topLengthX, lengthY: topLengthY } = useSwipe(dragHandleRef, {
  threshold: 0,
  passive: true,
  onSwipeStart: () => {
    dragDirectionLock = null;
    dragStarted = false;
  },
  onSwipe: () => {
    if (dragDirectionLock === "h") return;
    if (!dragDirectionLock) {
      const ax = Math.abs(topLengthX.value);
      const ay = Math.abs(topLengthY.value);
      if (Math.max(ax, ay) < DIRECTION_LOCK_TOLERANCE) return;
      dragDirectionLock = ay > ax ? "v" : "h";
      if (dragDirectionLock === "h") return;
    }
    if (!dragStarted) {
      beginDrag();
      dragStarted = true;
    }
    const dy = -topLengthY.value;
    dragValue = dy >= 0 ? dy : dy * 0.2;
    scheduleFlush(Math.max(dragValue, 0));
  },
  onSwipeEnd: () => {
    const wasDragging = dragStarted;
    dragDirectionLock = null;
    dragStarted = false;
    if (wasDragging) finishCardDrag(dragValue > CLOSE_THRESHOLD);
  },
});

let pointerCloseId: number | null = null;
let pointerCloseStartX = 0;
let pointerCloseStartY = 0;
let pointerCloseLocked: "h" | "v" | null = null;
let pointerCloseStarted = false;

const resetPointerCloseDrag = (): void => {
  pointerCloseId = null;
  pointerCloseLocked = null;
  pointerCloseStarted = false;
};

const onClosePointerDown = (event: PointerEvent): void => {
  event.preventDefault();
  event.stopPropagation();
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  pointerCloseId = event.pointerId;
  pointerCloseStartX = event.clientX;
  pointerCloseStartY = event.clientY;
  pointerCloseLocked = null;
  pointerCloseStarted = false;
  dragValue = 0;
};

const onClosePointerMove = (event: PointerEvent): void => {
  if (pointerCloseId !== event.pointerId) return;
  event.stopPropagation();
  const dx = event.clientX - pointerCloseStartX;
  const dy = event.clientY - pointerCloseStartY;
  if (!pointerCloseLocked) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < DIRECTION_LOCK_TOLERANCE) return;
    pointerCloseLocked = Math.abs(dy) > Math.abs(dx) ? "v" : "h";
    if (pointerCloseLocked === "v") {
      (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    }
  }
  if (pointerCloseLocked !== "v") return;
  event.preventDefault();
  if (!pointerCloseStarted) {
    beginDrag();
    pointerCloseStarted = true;
  }
  dragValue = dy >= 0 ? dy : dy * 0.2;
  scheduleFlush(Math.max(dragValue, 0));
};

const onClosePointerEnd = (event: PointerEvent): void => {
  if (pointerCloseId !== event.pointerId) return;
  event.preventDefault();
  event.stopPropagation();
  (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  const shouldClose = pointerCloseStarted && dragValue > CLOSE_THRESHOLD;
  const shouldRestore = pointerCloseStarted;
  resetPointerCloseDrag();
  if (shouldRestore) finishCardDrag(shouldClose);
};

const onClosePointerCancel = (event: PointerEvent): void => {
  if (pointerCloseId !== event.pointerId) return;
  event.stopPropagation();
  (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  const shouldRestore = pointerCloseStarted;
  resetPointerCloseDrag();
  if (shouldRestore) finishCardDrag(false);
};

const onSeekDragEnd = (value: number) => {
  player.seek(value);
};

const lyricControlsVisible = ref(false);
const lyricControlsWakeBlocking = ref(false);
const quickActionsOpen = ref(false);
const qualityMenuOpen = ref(false);
const toolDialogOpen = ref(false);
const popupExclusionOpen = computed(() => quickActionsOpen.value || qualityMenuOpen.value);
const overlayPanelOpen = computed(() => popupExclusionOpen.value || toolDialogOpen.value);
/** 竖屏浮层选择器：快捷面板或音质选单打开期间其矩形从原生歌词层触摸命中区中排除 */
const OVERLAY_PANEL_SELECTOR = ".quick-actions-popover, .quality-control-popup";
let lyricControlsTimer = 0;
let lyricControlsWakeBlockTimer = 0;
let ignoreControlsClickUntil = 0;
let lyricPointerStart: { x: number; y: number; time: number; controlsTap: boolean } | null = null;
let lyricWakeShieldPointerStart: { id: number; x: number; y: number; time: number } | null = null;
const LYRIC_CONTROLS_AUTO_HIDE_MS = 3000;
const LYRIC_CONTROLS_TAP_THRESHOLD = 10;
const LYRIC_CONTROLS_WAKE_ZONE_MIN = 112;
const LYRIC_CONTROLS_WAKE_ZONE_MAX = 152;
const LYRIC_CONTROLS_WAKE_ZONE_RATIO = 0.16;
/** 歌词页 Hero 打开阶段沿用信息页底栏壳层，避免先卸载再挂载导致底栏闪一下。 */
const keepSharedControlsVisibleDuringLyricOpen = computed(
  () =>
    pendingLyricControlsReveal.value ||
    (heroTransitionActive.value && heroTransitionDirection.value === "open"),
);
const sharedControlsVisible = computed(
  () =>
    !isPhoneLandscape.value &&
    (currentPageType.value === "info" ||
      lyricControlsVisible.value ||
      overlayPanelOpen.value ||
      keepSharedControlsVisibleDuringLyricOpen.value),
);
const lyricControlsWakeShieldVisible = computed(
  () =>
    !isPhoneLandscape.value &&
    currentPageType.value === "lyric" &&
    !sharedControlsVisible.value &&
    !status.fullQueueOpen &&
    !heroTransitionActive.value,
);

const clearLyricControlsTimer = (): void => {
  if (!lyricControlsTimer) return;
  window.clearTimeout(lyricControlsTimer);
  lyricControlsTimer = 0;
};

const hideLyricControls = (): void => {
  clearLyricControlsTimer();
  lyricControlsVisible.value = false;
};

const armLyricControlsAutoHide = (): void => {
  if (overlayPanelOpen.value) return;
  clearLyricControlsTimer();
  lyricControlsTimer = window.setTimeout(hideLyricControls, LYRIC_CONTROLS_AUTO_HIDE_MS);
};

const showLyricControls = (): void => {
  lyricControlsVisible.value = true;
  ignoreControlsClickUntil = Date.now() + 400;
  armLyricControlsAutoHide();
};

const onControlsClickCapture = (event: MouseEvent): void => {
  const target = event.target as HTMLElement | null;
  if (target?.closest(".lyric-page-toggle")) return;
  if (Date.now() < ignoreControlsClickUntil) {
    event.stopPropagation();
    event.preventDefault();
  }
};

const getLyricControlsWakeZoneHeight = (): number => {
  // 用响应式视口高度而非 window.innerHeight：排除区 computed 依赖它，
  // 旋转/窗口尺寸变化后需要重新计算
  const viewportHeight = height.value || window.innerHeight;
  const baseHeight = Math.min(
    LYRIC_CONTROLS_WAKE_ZONE_MAX,
    Math.max(LYRIC_CONTROLS_WAKE_ZONE_MIN, viewportHeight * LYRIC_CONTROLS_WAKE_ZONE_RATIO),
  );
  const safeBottom = getComputedStyle(document.documentElement)
    .getPropertyValue("--android-fullscreen-safe-bottom")
    .trim();
  return baseHeight + (Number.parseFloat(safeBottom) || 0);
};

/**
 * 原生歌词层底部触摸排除高度：跟随当前真正压在歌词区底部的 Web 浮层。
 * 浮层显示时按浮层高度排除；浮层收起到仅剩唤起区时按唤起区高度排除，
 * 否则唤起区上方的歌词行会落在「原生层不放行、WebView 又没有接收者」的死区导致点击无响应；
 * 横屏底栏位于歌词区下方不重叠，无需排除。
 */
const kotlinBottomExclusionPx = computed(() => {
  if (isPhoneLandscape.value) return 0;
  if (sharedControlsVisible.value) return lyricBottomExclusionPx.value;
  if (!lyricControlsWakeShieldVisible.value) return 0;
  return getLyricControlsWakeZoneHeight();
});

const isLyricControlsWakeZone = (event: PointerEvent): boolean => {
  const lyricBody = event.currentTarget as HTMLElement | null;
  const bottom = lyricBody?.getBoundingClientRect().bottom ?? window.innerHeight;
  return event.clientY >= bottom - getLyricControlsWakeZoneHeight();
};

const onLyricPointerDown = (event: PointerEvent): void => {
  const controlsTap = isLyricControlsWakeZone(event);
  lyricPointerStart = {
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
    controlsTap,
  };
  // Kotlin 渲染器的原生排除区已阻止唤醒区 tap 的 seek，
  // 此处再 suppressNextTapSeek 会误伤下一次合法歌词点击
  if (controlsTap && androidLyricRenderMode.value !== "kotlin") lyricRef.value?.suppressTapSeek();
};

const onLyricPointerUp = (event: PointerEvent): void => {
  if (!lyricPointerStart) return;
  const start = lyricPointerStart;
  lyricPointerStart = null;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  if (Math.hypot(dx, dy) > LYRIC_CONTROLS_TAP_THRESHOLD) return;
  if (event.timeStamp - start.time > 320) return;
  if (!start.controlsTap) return;
  event.stopPropagation();
  event.preventDefault();
  if (lyricControlsVisible.value) {
    hideLyricControls();
    return;
  }
  // 唤起底栏的这次触摸只负责显示，避免刚出现的控件被同一次手势误触导致闪隐。
  armLyricControlsWakeBlock();
  showLyricControls();
};

const onLyricPointerCancel = (): void => {
  lyricPointerStart = null;
};

const onLyricWakeShieldPointerDown = (event: PointerEvent): void => {
  event.stopPropagation();
  event.preventDefault();
  // Kotlin 渲染器的原生排除区已阻止唤醒区 tap 的 seek，
  // 此处再 suppressNextTapSeek 会误伤下一次合法歌词点击
  if (androidLyricRenderMode.value !== "kotlin") lyricRef.value?.suppressTapSeek();
  lyricWakeShieldPointerStart = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
  };
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
};

const onLyricWakeShieldPointerUp = (event: PointerEvent): void => {
  if (lyricWakeShieldPointerStart?.id !== event.pointerId) return;
  event.stopPropagation();
  event.preventDefault();
  (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  const start = lyricWakeShieldPointerStart;
  lyricWakeShieldPointerStart = null;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  if (Math.hypot(dx, dy) > LYRIC_CONTROLS_TAP_THRESHOLD) return;
  if (event.timeStamp - start.time > 320) return;
  armLyricControlsWakeBlock();
  showLyricControls();
};

const onLyricWakeShieldPointerCancel = (event: PointerEvent): void => {
  if (lyricWakeShieldPointerStart?.id !== event.pointerId) return;
  event.stopPropagation();
  (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  lyricWakeShieldPointerStart = null;
};

const armLyricControlsWakeBlock = (): void => {
  lyricControlsWakeBlocking.value = true;
  window.clearTimeout(lyricControlsWakeBlockTimer);
  lyricControlsWakeBlockTimer = window.setTimeout(releaseLyricControlsWakeBlock, 0);
};

const releaseLyricControlsWakeBlock = (): void => {
  window.clearTimeout(lyricControlsWakeBlockTimer);
  lyricControlsWakeBlockTimer = 0;
  lyricControlsWakeBlocking.value = false;
};

const showComments = (): void => {
  if (!media.track) return;
  status.showComments(media.track);
};

const onLyricControlsInteract = (): void => {
  armLyricControlsAutoHide();
};

// 两个面板共用底栏计时器，最后一个面板关闭后才恢复自动隐藏。
watch(overlayPanelOpen, (open) => {
  if (open) {
    lyricControlsVisible.value = true;
    clearLyricControlsTimer();
  } else if (currentPageType.value === "lyric" && lyricControlsVisible.value) {
    armLyricControlsAutoHide();
  }
});

interface MobileLyricHostController {
  setCurrentTime: (time: number) => void;
  freeze: () => void;
  resume: () => void;
  refreshLayout: () => void;
  suppressTapSeek: () => void;
}

const lyricRef = ref<MobileLyricHostController | null>(null);
const lyricMounted = ref(false);
const initialLyricTimeMs = ref(0);
let lyricViewportRefreshTimer = 0;
let previewLyricAnchorMs = 0;
let previewLyricAnchorAt = performance.now();

const lyricClockPlaying = computed(() => {
  if (!isAndroidPreview) return isPlaying.value;
  if (status.state === "paused" || status.state === "stopped") return false;
  if (status.state === "playing") return true;
  return isPhoneLandscape.value && hasLyric.value && hasTrack.value && !status.trackLoading;
});

const syncPreviewLyricClock = (positionMs = status.position): void => {
  if (!isAndroidPreview) return;
  previewLyricAnchorMs = Math.max(0, positionMs);
  previewLyricAnchorAt = performance.now();
};

const getLyricClockTime = (fallbackMs = getCurrentTime()): number => {
  if (!isAndroidPreview) return fallbackMs;
  const elapsedMs = lyricClockPlaying.value
    ? (performance.now() - previewLyricAnchorAt) * status.speed
    : 0;
  const durationMs = status.duration > 0 ? status.duration : Number.POSITIVE_INFINITY;
  return Math.min(previewLyricAnchorMs + elapsedMs, durationMs);
};

const { start: startTick, stop: stopTick } = usePlaybackTime((currentMs) => {
  if (!status.trackLoading && !media.lyricLoading) {
    const lyricTimeMs = getLyricClockTime(currentMs);
    lyricRef.value?.setCurrentTime(lyricTimeMs + status.lyricOffsetMs);
  }
});

const activateLyricRenderer = (): void => {
  syncPreviewLyricClock();
  initialLyricTimeMs.value = getLyricClockTime() + status.lyricOffsetMs;
  if (!lyricMounted.value) lyricMounted.value = true;
  window.clearTimeout(lyricViewportRefreshTimer);
  nextTick(() => {
    lyricRef.value?.resume();
    // 避免在 Hero 转场动画开始的同一帧进行同步重排，防止丢帧
    if (!heroTransitionActive.value) {
      lyricRef.value?.refreshLayout();
    }
    lyricViewportRefreshTimer = window.setTimeout(
      () => {
        lyricRef.value?.refreshLayout();
      },
      heroTransitionActive.value ? 600 : 340,
    );
    if (usesNativeKotlinLyricClock.value) stopTick();
    else startTick();
  });
};

watch(pageIndex, (idx) => {
  if (pageTypes.value[idx] !== "lyric") {
    hideLyricControls();
    window.clearTimeout(lyricViewportRefreshTimer);
    if (!isPhoneLandscape.value) {
      lyricRef.value?.freeze();
      stopTick();
    }
  }
  if (pageTypes.value[idx] === "lyric") {
    activateLyricRenderer();
  }
});

// 横屏歌词始终可见，进入横屏时自动挂载歌词并启动时钟
watch(isPhoneLandscape, (landscape) => {
  if (landscape && hasLyric.value) {
    activateLyricRenderer();
  } else if (!landscape && currentPageType.value !== "lyric") {
    lyricRef.value?.freeze();
    stopTick();
  }
});

watch(hasLyric, (value) => {
  if (value && isPhoneLandscape.value) {
    activateLyricRenderer();
    return;
  }
  if (value && lyricMounted.value) {
    initialLyricTimeMs.value = getLyricClockTime() + status.lyricOffsetMs;
  }
});

watch(
  () => media.parsedLyric,
  () => {
    lyricRef.value?.setCurrentTime(getLyricClockTime() + status.lyricOffsetMs);
  },
);

watch(
  () => [status.position, status.state, status.speed] as const,
  ([positionMs]) => {
    syncPreviewLyricClock(positionMs);
  },
);

watch(usesNativeKotlinLyricClock, (usesNativeClock) => {
  if (usesNativeClock) {
    stopTick();
  } else if (lyricMounted.value && (isPhoneLandscape.value || currentPageType.value === "lyric")) {
    startTick();
  }
});

onMounted(() => {
  syncPreviewLyricClock();
  // 横屏下打开播放器：isPhoneLandscape 在挂载时已为 true，watcher 不会再触发，
  // 此处必须主动挂载歌词，否则横屏看不到任何歌词
  if (isPhoneLandscape.value && hasLyric.value) {
    activateLyricRenderer();
    return;
  }
  if (pageIndex.value === 1) {
    initialLyricTimeMs.value = getLyricClockTime() + status.lyricOffsetMs;
    lyricMounted.value = true;
    nextTick(() => {
      lyricRef.value?.resume();
      if (usesNativeKotlinLyricClock.value) stopTick();
      else startTick();
    });
  }
});

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId);
  window.clearTimeout(heroTransitionTimer);
  clearHeroTransitionFrame();
  window.clearTimeout(lyricViewportRefreshTimer);
  releaseLyricControlsWakeBlock();
  clearLyricControlsTimer();
  resetPointerCloseDrag();
  resetInlineStyles();
  lyricRef.value?.freeze();
  stopTick();
});

const springConfig = computed(() => ({
  mass: settings.lyric.springMass,
  damping: settings.lyric.springDamping,
  stiffness: settings.lyric.springStiffness,
}));

const lyricPageToggleAction = computed<"open" | "close">(() => {
  if (heroTransitionActive.value) {
    return heroTransitionDirection.value === "open" ? "close" : "open";
  }
  return currentPageType.value === "lyric" ? "close" : "open";
});

watch(
  () => [
    settings.lyric.fontSize,
    settings.lyric.fontSizeLandscape,
    settings.lyric.fontWeight,
    settings.lyric.fontFamily,
  ],
  () => {
    nextTick(() => lyricRef.value?.refreshLayout());
  },
);
</script>

<template>
  <div
    ref="mobileStart"
    class="full-player-mobile"
    :class="{ 'pad-portrait': isPadPortrait, 'phone-landscape': isPhoneLandscape }"
    :style="{
      '--page-count': totalPages,
      '--landscape-cover-offset-x': `${settings.lyric.landscapeCoverOffsetX}px`,
      '--landscape-lyric-padding-x': `${settings.lyric.landscapeLyricPaddingX}px`,
    }"
    :data-orientation-phase="orientationPhase"
    :data-hero-close="heroTransitionActive && heroTransitionDirection === 'close'"
  >
    <div
      class="mobile-top-bar"
      :class="{ 'is-ui-hidden': uiHidden, 'is-lyric-open': isPhonePortraitLyricOpen }"
    >
      <div class="top-bar-left">
        <!-- 横屏纯净歌词切换（竖屏底部已有独立歌词/封面入口，避免重复） -->
        <button
          v-if="hasLyric && isPhoneLandscape"
          type="button"
          class="menu-icon"
          :class="{ open: !showLyric }"
          :inert="uiHidden || undefined"
          :aria-label="t('settings.fontConfig.fields.lyric')"
          @click="toggleLyric"
        >
          <IconLucideTextQuote :size="22" />
        </button>
      </div>
      <div class="top-bar-right">
        <!-- 播放器布局切换（仅横屏生效，竖屏保持固定卡片式 UI） -->
        <SPopover
          v-if="isPhoneLandscape"
          v-model:open="layoutPopoverOpen"
          trigger="click"
          side="bottom"
          align="end"
          :side-offset="8"
          cover
        >
          <template #trigger>
            <div class="menu-icon" aria-label="播放器布局">
              <IconLucideLayoutTemplate :size="22" />
            </div>
          </template>
          <div class="flex flex-col gap-2.5">
            <h4 class="m-0 text-sm font-medium leading-tight text-cover">
              {{ t("settings.playerLayout.label") }}
            </h4>
            <div
              role="radiogroup"
              :aria-label="t('settings.playerLayout.label')"
              class="grid grid-cols-2 gap-2"
            >
              <div
                v-for="option in PLAYER_LAYOUT_OPTIONS"
                :key="option.value"
                role="radio"
                tabindex="0"
                :aria-checked="settings.player.layout === option.value"
                class="flex flex-col items-center gap-1.5 p-1.5 rounded-xl cursor-pointer transition-colors outline-none focus-visible:bg-cover/12"
                :class="
                  settings.player.layout === option.value
                    ? 'bg-cover/14 text-cover'
                    : 'text-cover/60 hover:bg-cover/8'
                "
                @click="selectLayout(option.value)"
                @keydown.enter.prevent="selectLayout(option.value)"
                @keydown.space.prevent="selectLayout(option.value)"
              >
                <span class="text-xs leading-tight">{{ t(option.labelKey) }}</span>
              </div>
            </div>
          </div>
        </SPopover>
        <div
          v-if="canEnterImmersive || canExitLandscape || isImmersiveLandscape"
          class="menu-icon"
          @click="canExitLandscape || isImmersiveLandscape ? onExitImmersive() : onEnterImmersive()"
        >
          <IconLucideMinimize v-if="canExitLandscape || isImmersiveLandscape" :size="22" />
          <IconLucideFullscreen v-else :size="22" />
        </div>
        <div class="menu-icon top-bar-collapse-button" @click="onTopBarCollapse">
          <IconLucideChevronDown :size="22" />
        </div>
      </div>
    </div>

    <!-- 手机横屏手动隐藏底栏后的轻触恢复拦截层 -->
    <div v-if="canHideUi && uiHidden" class="ui-restore-shield" @pointerdown="onTapRestoreUi" />

    <OrientationOverlay />

    <div
      ref="dragHandleRef"
      class="drag-close-handle"
      :style="dragHandleStyle"
      aria-hidden="true"
      @pointerdown="onClosePointerDown"
      @pointermove="onClosePointerMove"
      @pointerup="onClosePointerEnd"
      @pointercancel="onClosePointerCancel"
    />

    <BottomSpectrum
      v-if="isPhoneLandscape && settings.player.enableSpectrum"
      :show="isPlaying"
      :height="72"
    />

    <!-- 手机横屏：按播放器布局分流四种形态 -->
    <div v-if="isPhoneLandscape" class="landscape-layout" :class="`is-layout-${playerLayout}`">
      <!-- 左：封面 + 歌曲信息 -->
      <div class="landscape-left" :class="{ 'has-together': showTogetherFull }">
        <!-- 全屏封面布局下封面铺满左栏，头像叠在封面顶部 -->
        <TogetherAudience
          v-if="playerLayout === 'fullCover'"
          class="landscape-audience is-overlay"
          :class="{ 'is-visible': showTogetherFull }"
          :visible="showTogetherFull"
        />
        <TogetherAudience
          v-else
          class="landscape-audience"
          :class="{ 'is-visible': showTogetherFull }"
          :visible="showTogetherFull"
        />
        <div ref="landscapeCoverRef" class="landscape-cover" data-stagger="cover">
          <PlayerCover />
        </div>
        <div v-if="playerLayout !== 'fullCover'" class="landscape-info" data-stagger="title">
          <div class="landscape-name text-hidden">{{ media.track?.title }}</div>
          <div class="landscape-ar-line text-hidden">
            <IconLucideUser :size="14" />
            <span class="ar text-hidden">
              {{ media.track?.artists.map((a) => a.name).join(" / ") }}
            </span>
          </div>
          <div v-if="media.track?.album?.name" class="landscape-album-line text-hidden">
            <IconLucideDisc3 :size="14" />
            <span class="album text-hidden">{{ media.track.album.name }}</span>
          </div>
        </div>
      </div>

      <!-- 右：歌词 -->
      <div class="landscape-right" :class="{ 'is-queue-open': status.fullQueueOpen }">
        <div
          class="lyric-body landscape-lyric-body"
          data-stagger="lyric"
          :style="{
            fontSize: `${settings.lyric.fontSizeLandscape}px`,
            fontWeight: String(settings.lyric.fontWeight),
            fontFamily: settings.lyric.fontFamily || undefined,
          }"
        >
          <AMLLLyrics
            v-if="lyricMounted && hasLyric && settings.lyric.engine === 'amll'"
            ref="lyricRef"
            :lyric-lines="media.parsedLyric"
            :initial-time="initialLyricTimeMs"
            :time-offset-ms="status.lyricOffsetMs"
            :playing="lyricClockPlaying"
            :align-position="settings.lyric.alignPosition"
            :word-fade-width="settings.lyric.wordFadeWidth"
            :hide-passed-lines="settings.lyric.hidePassedLines"
            :enable-blur="settings.lyric.enableBlur"
            :show-translation="settings.lyric.showTranslation"
            :show-line-romanization="settings.lyric.amllShowLineRomanization"
            :show-word-romanization="settings.lyric.amllShowWordRomanization"
            @seek="player.seek($event)"
          />
          <AndroidMainLyricHost
            v-else-if="lyricMounted && hasLyric"
            ref="lyricRef"
            :lyric-lines="media.parsedLyric"
            :initial-time="initialLyricTimeMs"
            :time-offset-ms="status.lyricOffsetMs"
            :playing="lyricClockPlaying"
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
            :unlock-fps-limit="settings.system.androidLyric.unlockFpsLimit"
            :render-mode="androidLyricRenderMode"
            :bottom-exclusion-height-px="0"
            :visible="lyricRendererVisible && !pickerOpen && !status.commentsOpen"
            :interactive="lyricRendererInteractive && !status.commentsOpen"
            @seek="player.seek($event)"
          />
          <div
            v-else-if="lyricMounted && !hasLyric"
            class="w-full h-full flex items-center justify-center text-cover/30"
          >
            暂无歌词
          </div>
        </div>
        <Transition name="landscape-queue">
          <div
            v-if="status.fullQueueOpen"
            class="landscape-queue-panel"
            data-no-page-swipe
            @pointerdown.stop
            @pointermove.stop
            @pointerup.stop
            @touchstart.stop.passive
            @touchmove.stop.passive
            @touchend.stop.passive
          >
            <QueuePanel @close="status.fullQueueOpen = false" />
          </div>
        </Transition>
      </div>
    </div>

    <!-- 横屏底栏：进度条 + 控制按钮（对齐参考项目 PlayerControl 三列 grid） -->
    <div
      v-if="isPhoneLandscape"
      class="landscape-controls"
      :class="uiHidden ? 'is-ui-hidden' : ''"
      data-no-page-swipe
      data-stagger="control"
    >
      <div class="landscape-control-left">
        <!-- 喜欢歌曲 -->
        <div
          class="menu-icon"
          :class="{ disabled: !hasTrack }"
          @click="hasTrack && fav.toggle(media.track)"
        >
          <IconFavorite v-if="fav.isLiked(media.track)" :size="22" />
          <IconFavoriteOutline v-else :size="22" />
        </div>
        <!-- 快捷操作菜单（频谱/AMLL/动态封面/逐词等） -->
        <QuickActionsMenu variant="control" cover landscape />
        <!-- 隐藏界面 -->
        <div v-if="canHideUi" class="menu-icon" aria-label="隐藏界面" @click="onHideUi">
          <IconLucideEyeOff :size="22" />
        </div>
      </div>
      <div class="landscape-control-center">
        <div class="landscape-buttons" v-on="playbackPointers">
          <div
            class="btn-icon"
            @click="
              fmMode
                ? player.dislikeFmTrack()
                : heartMode
                  ? player.exitHeartMode()
                  : player.toggleShuffleMode()
            "
          >
            <IconLucideHeartOff v-if="fmMode" :size="20" />
            <IconSpHeartMode v-else-if="heartMode" :size="20" />
            <IconLucideShuffle v-else-if="shuffleMode === 'on'" :size="20" />
            <IconSpPlayOrder v-else :size="20" />
          </div>
          <div
            class="btn-icon"
            :class="{ disabled: !media.track || fmMode }"
            @click="player.prevTrack()"
          >
            <IconLucideSkipBack :size="26" />
          </div>
          <div
            class="btn-icon play-pause"
            :class="{ disabled: !media.track && !isLoading, loading: isLoading }"
            @click="player.togglePlay()"
          >
            <IconLucidePause v-if="isPlaying" :size="28" />
            <IconLucidePlay v-else :size="28" />
          </div>
          <div class="btn-icon" :class="{ disabled: !media.track }" @click="player.nextTrack(true)">
            <IconLucideSkipForward :size="26" />
          </div>
          <div class="btn-icon" :class="{ disabled: fmMode }" @click="player.cycleRepeatMode()">
            <IconLucideInfinity v-if="fmMode" :size="20" />
            <IconLucideRepeat1 v-else-if="repeatMode === 'one'" :size="20" />
            <IconLucideRepeat v-else :size="20" />
          </div>
        </div>
        <div class="landscape-progress">
          <span class="landscape-time-text">{{ formatTime(position) }}</span>
          <WavySeekBar
            v-if="settings.appearance.wavyProgressBar"
            :model-value="position"
            :min="0"
            :max="duration"
            :step="100"
            :playing="lyricClockPlaying"
            :height="8"
            :stroke-width="3"
            :wavelength="24"
            :amplitude="3.2"
            :wave-speed="28"
            active-color="rgb(var(--s-cover))"
            inactive-color="rgb(var(--s-cover) / 0.25)"
            thumb-color="rgb(var(--s-cover))"
            class="flex-1"
            @drag-end="onSeekDragEnd"
          />
          <SSlider
            v-else
            :model-value="position"
            :min="0"
            :max="duration"
            :step="100"
            :track-height="3"
            :thumb-size="10"
            cover
            class="flex-1"
            @drag-end="onSeekDragEnd"
          />
          <span class="landscape-time-text">
            -{{ formatTime(Math.max(duration - position, 0)) }}
          </span>
        </div>
      </div>
      <div class="landscape-control-right">
        <QualityControl :cover="true" :interactive="settings.appearance.showQualitySwitch" />
        <SPopover
          v-model:open="landscapeVolumePopoverOpen"
          trigger="click"
          side="top"
          align="center"
          :side-offset="10"
          cover
          content-class="!p-0"
        >
          <template #trigger>
            <div class="menu-icon" aria-label="音量" @wheel.prevent="onLandscapeVolumeWheel">
              <IconLucideVolumeX v-if="volumePercent === 0" :size="22" />
              <IconLucideVolume1 v-else-if="volumePercent < 50" :size="22" />
              <IconLucideVolume2 v-else :size="22" />
            </div>
          </template>
          <div class="landscape-volume-panel" @wheel.prevent="onLandscapeVolumeWheel">
            <div class="landscape-volume-slider">
              <SSlider
                :model-value="status.volume"
                :min="0"
                :max="1"
                :step="0.01"
                :thumb-size="15"
                :track-height="5"
                cover
                vertical
                @change="player.setVolume($event)"
              />
            </div>
            <button class="landscape-volume-value" type="button" @click="toggleLandscapeMute">
              {{ volumePercent }}%
            </button>
          </div>
        </SPopover>
        <div
          v-if="!fmMode"
          class="menu-icon landscape-queue-trigger"
          :class="{ open: status.fullQueueOpen }"
          aria-label="播放列表"
          @click="status.fullQueueOpen = !status.fullQueueOpen"
        >
          <IconLucideListMusic :size="22" />
          <span v-if="queueLength > 0" class="landscape-queue-badge">
            {{ landscapeQueueBadgeText }}
          </span>
        </div>
      </div>
    </div>

    <!-- 手机竖屏：滑动双页布局 -->
    <div
      v-if="!isPhoneLandscape"
      class="mobile-pages"
      :class="{
        'transition-none': pageTransitionDisabled,
        'lyric-sheet-open': isPhonePortraitLyricOpen,
        'lyric-hero-active': heroTransitionActive,
        'lyric-hero-open': heroTransitionActive && heroTransitionDirection === 'open',
        'lyric-hero-close': heroTransitionActive && heroTransitionDirection === 'close',
      }"
    >
      <div class="mobile-page info-page">
        <div class="cover-region" :class="{ 'has-together': showTogetherFull }">
          <TogetherAudience
            class="portrait-audience"
            :class="{ 'is-visible': showTogetherFull }"
            :visible="showTogetherFull"
          />
          <div ref="infoCoverRef" class="cover-shell">
            <PlayerCover />
          </div>
        </div>

        <div class="info-controls">
          <div ref="infoSongDataRef" class="song-data" :class="{ 'meta-hidden': !infoMetaVisible }">
            <PlayerData ref="infoPlayerDataRef" align="center" />
          </div>
        </div>
      </div>

      <div v-if="hasLyric" class="mobile-page lyric-page">
        <div class="lyric-header">
          <div class="lyric-track-info">
            <div ref="lyricCoverRef" class="lyric-cover">
              <SImg :src="media.track?.cover" class="size-full object-cover" decoding="async" />
            </div>
            <div
              ref="lyricTitleBlockRef"
              class="lyric-title-block min-w-0 flex-1 flex flex-col items-start"
            >
              <div class="max-w-full flex flex-col items-start">
                <div
                  ref="lyricTitleRef"
                  class="truncate text-[18px] leading-tight font-semibold text-cover mb-[2px] max-w-full"
                >
                  {{ media.track?.title }}
                </div>
                <div ref="lyricArtistRef" class="truncate text-[13px] text-cover/60 max-w-full">
                  <template v-if="validArtists.length">
                    <template
                      v-for="(artist, index) in validArtists"
                      :key="`${artist.id ?? ''}-${index}`"
                    >
                      <span>{{ artist.name }}</span>
                      <span v-if="index < validArtists.length - 1" class="mx-0.5 opacity-50">
                        /
                      </span>
                    </template>
                  </template>
                  <span v-else class="opacity-50">{{ t("playlist.unknownArtist") }}</span>
                </div>
              </div>
            </div>
          </div>
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="48"
            class="shrink-0 ml-3"
            @click="fav.toggle(media.track)"
          >
            <template #icon>
              <IconFavorite v-if="fav.isLiked(media.track)" class="size-7" />
              <IconFavoriteOutline v-else class="size-7" />
            </template>
          </SButton>
        </div>

        <div
          class="lyric-body"
          :style="{
            /* 手机竖屏以 / 430 * 100vmin 为基准；平板短边接近横屏高度，
               改用与横屏一致的 / 1080 * 短边基准，避免开启自适应后竖屏字号远大于横屏 */
            fontSize: settings.lyric.adaptiveFontSize
              ? `calc(${settings.lyric.fontSize} / ${isAndroidTablet ? 1080 : 430} * 100vmin)`
              : `${settings.lyric.fontSize}px`,
            fontWeight: String(settings.lyric.fontWeight),
            fontFamily: settings.lyric.fontFamily || undefined,
          }"
          @pointerdown="onLyricPointerDown"
          @pointerup="onLyricPointerUp"
          @pointercancel="onLyricPointerCancel"
        >
          <AMLLLyrics
            v-if="lyricMounted && hasLyric && settings.lyric.engine === 'amll'"
            ref="lyricRef"
            :lyric-lines="media.parsedLyric"
            :initial-time="initialLyricTimeMs"
            :playing="lyricClockPlaying"
            :align-position="settings.lyric.alignPosition"
            :word-fade-width="settings.lyric.wordFadeWidth"
            :hide-passed-lines="settings.lyric.hidePassedLines"
            :enable-blur="settings.lyric.enableBlur"
            :show-translation="settings.lyric.showTranslation"
            :show-line-romanization="settings.lyric.amllShowLineRomanization"
            :show-word-romanization="settings.lyric.amllShowWordRomanization"
            @seek="player.seek($event)"
          />
          <AndroidMainLyricHost
            v-else-if="lyricMounted && hasLyric"
            ref="lyricRef"
            :lyric-lines="media.parsedLyric"
            :initial-time="initialLyricTimeMs"
            :time-offset-ms="status.lyricOffsetMs"
            :playing="isPlaying"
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
            :enable-word-block-segmentation="enableWordBlockSegmentation"
            :auto-font-size="settings.lyric.adaptiveFontSize"
            :show-translation="settings.lyric.showTranslation"
            :show-romanization="settings.lyric.showRomanization"
            :enable-hdr="settings.lyric.enableHdr"
            :unlock-fps-limit="settings.system.androidLyric.unlockFpsLimit"
            :render-mode="androidLyricRenderMode"
            :bottom-exclusion-height-px="kotlinBottomExclusionPx"
            :visible="
              lyricRendererVisible && !pickerOpen && !status.commentsOpen && !toolDialogOpen
            "
            :interactive="lyricRendererInteractive && !status.commentsOpen && !toolDialogOpen"
            :touch-exclusion-selector="popupExclusionOpen ? OVERLAY_PANEL_SELECTOR : undefined"
            :kotlin-align-offset="0.1"
            @seek="player.seek($event)"
          />
        </div>
      </div>

      <div
        ref="heroLayerRef"
        class="lyric-hero-layer"
        :class="{ 'is-active': heroTransitionActive }"
        aria-hidden="true"
      >
        <div ref="heroCoverLayerRef" class="lyric-hero-cover" :style="heroCoverStyle">
          <!-- 常驻挂载并与 PlayerCover 保持一致优先取高清封面缓存，避免大封面交接时发生 300px 缩略图与原图切换 -->
          <SImg
            :src="media.track?.coverOriginal || media.track?.cover"
            class="size-full object-cover"
            decoding="async"
          />
        </div>
        <div
          class="lyric-hero-song-data"
          :class="[
            `state-${heroSongState}`,
            heroSongState,
            { 'artist-transition-ready': heroArtistTransitionEnabled },
          ]"
        >
          <div ref="heroTitleRef" class="lyric-hero-title truncate" :style="heroTitleStyle">
            {{ media.track?.title }}
          </div>
          <div ref="heroArtistRef" class="lyric-hero-artist" :style="heroArtistStyle">
            <!-- 麦克风图标只存在于信息页那一行，飞向歌词页时渐隐，文本随之左移 -->
            <span ref="heroArtistIconRef" class="lyric-hero-artist-icon">
              <IconLucideMic class="shrink-0 translate-y-px text-cover/40" />
            </span>
            <span class="lyric-hero-artist-text truncate">
              <template v-if="validArtists.length">
                <template
                  v-for="(artist, index) in validArtists"
                  :key="`${artist.id ?? ''}-${index}`"
                >
                  <span>{{ artist.name }}</span>
                  <span v-if="index < validArtists.length - 1" class="mx-0.5 opacity-50">/</span>
                </template>
              </template>
              <span v-else class="opacity-50">{{ t("playlist.unknownArtist") }}</span>
            </span>
          </div>
        </div>
      </div>
    </div>

    <div
      v-if="lyricControlsWakeShieldVisible"
      class="lyric-controls-wake-shield"
      aria-hidden="true"
      @pointerdown="onLyricWakeShieldPointerDown"
      @pointerup="onLyricWakeShieldPointerUp"
      @pointercancel="onLyricWakeShieldPointerCancel"
      @click.stop.prevent
    />

    <Transition name="lyric-controls">
      <div
        v-if="sharedControlsVisible"
        class="lyric-floating-controls shared-player-controls"
        :class="{
          'is-ui-hidden': uiHidden,
          'is-wake-blocking': currentPageType === 'lyric' && lyricControlsWakeBlocking,
          'is-transition-locking':
            currentPageType === 'lyric' && keepSharedControlsVisibleDuringLyricOpen,
        }"
        data-no-page-swipe
        @pointerdown.stop="currentPageType === 'lyric' && onLyricControlsInteract()"
        @pointermove.stop
        @pointerup.stop
        @pointercancel.stop
        @touchstart.stop.passive
        @touchmove.stop.passive
        @touchend.stop.passive
        @touchcancel.stop.passive
        @mousedown.stop
        @mouseup.stop
        @click.capture="currentPageType === 'lyric' && onControlsClickCapture($event)"
        @click.stop="currentPageType === 'lyric' && onLyricControlsInteract()"
      >
        <div class="lyric-floating-actions">
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="40"
            :disabled="!hasTrack"
            @click.stop="hasTrack && fav.toggle(media.track)"
          >
            <template #icon>
              <IconFavorite v-if="fav.isLiked(media.track)" :size="22" />
              <IconFavoriteOutline v-else :size="22" />
            </template>
          </SButton>
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="40"
            :disabled="!hasTrack"
            :aria-label="t('comments.name')"
            class="portrait-comments-button"
            @click.stop="showComments"
          >
            <template #icon><IconLucideMessageCircle :size="22" /></template>
          </SButton>
          <SButton
            v-if="media.track?.source === 'local' || media.track?.source === 'netease'"
            type="cover"
            variant="ghost"
            circle
            :size="40"
            @click.stop="media.track && openPicker([media.track])"
          >
            <template #icon><IconLucideListPlus :size="22" /></template>
          </SButton>
          <QuickActionsMenu
            variant="mobile"
            :tablet="isAndroidTablet"
            show-playback-tools
            @update:open="quickActionsOpen = $event"
            @update:tool-open="toolDialogOpen = $event"
          />
          <button
            v-if="!fmMode"
            class="mobile-queue-trigger"
            :class="{ open: status.fullQueueOpen }"
            type="button"
            aria-label="播放列表"
            @click.stop="status.fullQueueOpen = !status.fullQueueOpen"
          >
            <IconLucideListMusic :size="20" />
            <span v-if="queueLength > 0" class="landscape-queue-badge">
              {{ landscapeQueueBadgeText }}
            </span>
          </button>
        </div>

        <div class="lyric-floating-progress">
          <WavySeekBar
            v-if="settings.appearance.wavyProgressBar"
            :model-value="position"
            :min="0"
            :max="duration"
            :step="100"
            :playing="isPlaying"
            :height="14"
            :stroke-width="5"
            :wavelength="28"
            :amplitude="4.5"
            :wave-speed="28"
            active-color="rgb(var(--s-cover))"
            inactive-color="rgb(var(--s-cover) / 0.24)"
            thumb-color="rgb(var(--s-cover))"
            class="w-full"
            @drag-start="currentPageType === 'lyric' && onLyricControlsInteract()"
            @change="currentPageType === 'lyric' && onLyricControlsInteract()"
            @drag-end="onSeekDragEnd"
          />
          <SSlider
            v-else
            :model-value="position"
            :min="0"
            :max="duration"
            :step="100"
            :track-height="4"
            :thumb-size="14"
            cover
            class="w-full"
            @drag-start="currentPageType === 'lyric' && onLyricControlsInteract()"
            @change="currentPageType === 'lyric' && onLyricControlsInteract()"
            @drag-end="onSeekDragEnd"
          />
          <div class="lyric-floating-time-row">
            <span>{{ formatTime(position) }}</span>
            <QualityControl
              v-if="qualityLevel"
              cover
              :interactive="settings.appearance.showQualitySwitch"
              @update:open="qualityMenuOpen = $event"
            >
              <template #trigger="{ qualityLabel, isLossless, canSwitch }">
                <span
                  :class="['lyric-floating-quality', canSwitch && 'is-switchable']"
                  @pointerdown.stop
                  @touchstart.stop
                >
                  <IconSpLossless v-if="isLossless" class="text-[1.15em]" />
                  {{ qualityLabel }}
                </span>
              </template>
            </QualityControl>
            <span v-else />
            <span>-{{ formatTime(Math.max(duration - position, 0)) }}</span>
          </div>
        </div>

        <div class="lyric-floating-buttons" v-on="playbackPointers">
          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="40"
            aria-label="切换播放模式"
            @click.stop="
              fmMode
                ? player.dislikeFmTrack()
                : heartMode
                  ? player.exitHeartMode()
                  : player.toggleShuffleMode()
            "
          >
            <template #icon>
              <IconLucideHeartOff v-if="fmMode" :size="20" />
              <IconSpHeartMode v-else-if="heartMode" :size="20" />
              <IconLucideShuffle v-else-if="shuffleMode === 'on'" :size="20" />
              <IconSpPlayOrder v-else :size="20" />
            </template>
          </SButton>

          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="54"
            :disabled="!media.track || fmMode"
            @click.stop="player.prevTrack()"
          >
            <template #icon><IconLucideSkipBack :size="30" /></template>
          </SButton>

          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="68"
            :loading="isLoading"
            :disabled="!media.track && !isLoading"
            @click.stop="player.togglePlay()"
          >
            <template #icon>
              <IconLucidePause v-if="isPlaying" :size="40" />
              <IconLucidePlay v-else :size="40" />
            </template>
          </SButton>

          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="54"
            :disabled="!media.track"
            @click.stop="player.nextTrack(true)"
          >
            <template #icon><IconLucideSkipForward :size="30" /></template>
          </SButton>

          <SButton
            type="cover"
            variant="ghost"
            circle
            :size="40"
            :disabled="fmMode"
            aria-label="切换循环模式"
            @click.stop="player.cycleRepeatMode()"
          >
            <template #icon>
              <IconLucideInfinity v-if="fmMode" :size="20" />
              <IconLucideRepeat1 v-else-if="repeatMode === 'one'" :size="20" />
              <IconLucideRepeat v-else :size="20" />
            </template>
          </SButton>
        </div>

        <!-- 固定底部占位行，避免无歌词时播放控件下沉与右下角队列按钮重叠或在切歌时跳动 -->
        <div class="lyric-floating-footer">
          <button
            v-if="hasLyric"
            class="lyric-entry-bottom lyric-floating-back lyric-page-toggle"
            type="button"
            :aria-label="lyricPageToggleAction === 'close' ? '返回封面页' : '打开歌词页'"
            @pointerdown.stop
            @click.stop="lyricPageToggleAction === 'close' ? closeLyricPage() : openLyricPage()"
          >
            <IconLucideListMusic v-if="lyricPageToggleAction === 'close'" :size="18" />
            <IconLucideTextQuote v-else :size="18" />
            <span>{{ lyricPageToggleAction === "close" ? "封面" : "歌词" }}</span>
          </button>
        </div>
      </div>
    </Transition>

    <Transition name="landscape-queue">
      <div
        v-if="!isPhoneLandscape && status.fullQueueOpen"
        class="mobile-queue-panel"
        data-no-page-swipe
        @pointerdown.stop
        @pointermove.stop
        @pointerup.stop
        @pointercancel.stop
        @touchstart.stop.passive
        @touchmove.stop.passive
        @touchend.stop.passive
        @touchcancel.stop.passive
        @mousedown.stop
        @mouseup.stop
        @click.stop
      >
        <QueuePanel compact @close="status.fullQueueOpen = false" />
      </div>
    </Transition>
  </div>
  <PlaylistPickerDialog v-model:open="pickerOpen" :mode="pickerMode" :tracks="pickerTracks" />
</template>

<style scoped>
.full-player-mobile {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: pan-y;
}

.mobile-top-bar {
  position: absolute;
  inset: 0 0 auto;
  height: calc(48px + var(--mobile-safe-top, var(--safe-area-top, 0px)));
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--mobile-safe-top, var(--safe-area-top, 0px)) 16px 0;
  z-index: 30;
  pointer-events: none;
}

.mobile-top-bar .s-button {
  pointer-events: auto;
}

.mobile-top-bar .top-bar-left,
.mobile-top-bar .top-bar-right > .menu-icon {
  transition:
    opacity 0.3s ease,
    background-color 0.3s,
    transform 0.3s;
}

.mobile-top-bar.is-lyric-open .top-bar-left,
.mobile-top-bar.is-lyric-open .top-bar-left .menu-icon,
.mobile-top-bar.is-lyric-open .top-bar-right > .menu-icon:not(.top-bar-collapse-button) {
  opacity: 0;
  pointer-events: none;
}

.mobile-top-bar-placeholder {
  width: 40px;
  height: 40px;
}

/* 手动隐藏播放页元信息：顶栏、横屏底栏、平板浮动控制区淡出并放弃事件 */
.mobile-top-bar.is-ui-hidden,
.mobile-top-bar.is-ui-hidden .menu-icon,
.landscape-controls.is-ui-hidden,
.lyric-floating-controls.is-ui-hidden,
.lyric-floating-controls.is-ui-hidden > * {
  opacity: 0;
  pointer-events: none;
}

/* 隐藏 UI 后的全屏轻触恢复拦截层 */
.ui-restore-shield {
  position: absolute;
  inset: 0;
  z-index: 250;
  cursor: default;
  pointer-events: auto;
  touch-action: manipulation;
}

.drag-close-handle {
  position: absolute;
  z-index: 20;
  touch-action: none;
}

.mobile-pages {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: 1fr;
  grid-template-rows: 1fr;
  height: 100%;
}

.mobile-pages.lyric-sheet-open {
}

.mobile-page {
  position: relative;
  height: 100%;
  min-width: 0;
  pointer-events: auto;
  grid-area: 1 / 1;
}

.info-page {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0 20px
    calc(
      clamp(236px, calc(var(--page-zoom-100vh, 100vh) * 0.25), 260px) +
        var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px))
    );
  transition:
    transform 0.5s cubic-bezier(0.25, 1, 0.5, 1),
    opacity 0.32s ease;
}

.lyric-sheet-open .info-page {
  transform: translate3d(0, -16px, 0);
  opacity: 0;
  pointer-events: none;
}

/* hero 转场期间 info-page 保持原位不淡出，底栏持续可见被歌词页底栏直接覆盖 */
.lyric-hero-active .info-page {
  transform: none !important;
  opacity: 1 !important;
  pointer-events: auto !important;
}

.info-controls {
  position: relative;
  z-index: 10;
  display: flex;
  flex-direction: column;
  width: 100%;
  margin-top: auto;
  pointer-events: auto;
}

.cover-region {
  position: relative;
  display: flex;
  width: 100%;
  min-height: 0;
  margin-top: calc(52px + var(--mobile-safe-top, var(--safe-area-top, 0px)));
  margin-bottom: 18px;
  flex: 1 1 0;
  align-items: center;
  justify-content: center;
  transition:
    min-height var(--together-duration) var(--together-easing),
    margin-top var(--together-duration) var(--together-easing);
}

/* 一起听：封面上方腾出头像行，封面同步缩小，底边位置不变 */
.cover-region.has-together {
  flex: 0 0 auto;
  min-height: clamp(160px, calc(var(--page-zoom-100vh, 100vh) * 0.42 - 104px), 256px);
  margin-top: calc(156px + var(--mobile-safe-top, var(--safe-area-top, 0px)));
}

.portrait-audience {
  position: absolute;
  bottom: 100%;
  left: 0;
  right: 0;
  padding-bottom: 12px;
  opacity: 0;
  transform: translateY(12px) scale(0.9);
  pointer-events: none;
  transition:
    opacity var(--together-duration) var(--together-easing),
    transform var(--together-duration) var(--together-easing);
}

.portrait-audience.is-visible {
  opacity: 1;
  transform: none;
}

.cover-shell {
  position: relative;
  width: clamp(
    220px,
    min(calc(var(--page-zoom-100vw, 100vw) * 0.72), calc(var(--page-zoom-100vh, 100vh) * 0.4)),
    440px
  );
  transition: width var(--together-duration) var(--together-easing);
}

.cover-region.has-together .cover-shell {
  width: clamp(180px, 52vw, 256px);
}

.lyric-sheet-open .cover-shell {
  opacity: 0;
}

.lyric-hero-active .cover-shell {
  opacity: 0;
}

.song-data {
  position: relative;
  z-index: 10;
  width: 100%;
  margin-bottom: 24px;
  pointer-events: auto;
}

/* 非 Hero 行（注释/元信息标签/专辑/播放来源）与 Hero 飞行同长淡入：
   返回时渐变出现。但在打开歌词页时（lyric-hero-open），为了避免与飞行的标题/歌手重叠残影，瞬间消失。 */
.song-data :deep(> div > :not(.song-data-hero-row)) {
  transition:
    opacity 0.5s cubic-bezier(0.25, 1, 0.5, 1),
    transform 0.5s cubic-bezier(0.25, 1, 0.5, 1);
}

.song-data.meta-hidden :deep(> div > :not(.song-data-hero-row)) {
  opacity: 0;
  transform: translate3d(0, -4px, 0);
}

.lyric-hero-open .song-data.meta-hidden :deep(> div > :not(.song-data-hero-row)) {
  transition: none;
}

/* Hero 期例外：标题/歌手由浮层精确接管，其余行留在文档流里随转场淡出 */
.lyric-sheet-open:not(.lyric-hero-active) .song-data {
  opacity: 0;
}

/* 浮层飞行的两行必须瞬时让位：换成淡出会与浮层重影成双层标题/歌手 */
.lyric-hero-active .song-data :deep(> div > .song-data-hero-row) {
  opacity: 0;
}

.info-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  width: 100%;
  margin-bottom: 12px;
  pointer-events: auto;
}

.progress-region {
  position: relative;
  z-index: 10;
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 8px;
  padding: 0 16px;
  margin-bottom: 24px;
  pointer-events: auto;
}

.controls-region {
  position: relative;
  z-index: 10;
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
  pointer-events: auto;
}

.lyric-page {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  width: 100% !important;
  padding: calc(44px + var(--mobile-safe-top, var(--safe-area-top, 0px))) 20px
    calc(24px + var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px)));
  overflow: hidden;
  z-index: 10;
  background:
    radial-gradient(circle at 50% 0%, rgb(var(--s-cover) / 0.18), transparent 42%),
    linear-gradient(
      180deg,
      rgb(var(--s-surface) / 0.28) 0%,
      rgb(var(--s-surface) / 0.08) 56%,
      rgb(var(--s-surface) / 0.18) 100%
    );
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.42s cubic-bezier(0.22, 1, 0.36, 1);
  contain: paint;
}

.lyric-sheet-open .lyric-page {
  opacity: 1;
  pointer-events: auto;
}

.lyric-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 74px;
  margin-bottom: 20px;
  opacity: 0;
  transition: opacity 0.34s ease 120ms;
}

.lyric-sheet-open .lyric-header {
  opacity: 1;
}

.lyric-track-info {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 16px;
}

.lyric-cover {
  width: 50px;
  height: 50px;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 6px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
}

.lyric-sheet-open .lyric-cover,
.lyric-sheet-open .lyric-title-block {
  opacity: 1;
}

.lyric-hero-active .lyric-cover,
.lyric-hero-active .lyric-title-block {
  opacity: 0;
}

.lyric-hero-layer {
  position: absolute;
  inset: 0;
  z-index: 120;
  pointer-events: none;
  visibility: hidden;
  opacity: 0;
}

.lyric-hero-layer.is-active {
  visibility: visible;
  opacity: 1;
}

.lyric-hero-cover {
  position: absolute;
  width: 50px;
  height: 50px;
  overflow: hidden;
  border-radius: 32px;
  box-shadow: 0 0 20px 10px rgba(0, 0, 0, 0.1);
  transform: translateZ(0);
}

.lyric-hero-layer.is-active .lyric-hero-cover {
  will-change: transform, border-radius, box-shadow;
}

.lyric-hero-song-data {
  /* PlayerData 的标题 2em / 歌手 1.2em / 行距 0.5em 均基于它的基数字号，这里镜像同一表达式 */
  --hero-base-font: clamp(12px, calc(14 / 1080 * var(--page-zoom-100vh, 100vh)), 16px);
}

/* 两行直接采用绝对定位，由 JS 注入 `transform: scale` / `translate` 进行 FLIP 动画，避免布局抖动 */
.lyric-hero-layer.is-active .lyric-hero-title,
.lyric-hero-layer.is-active .lyric-hero-artist {
  will-change: transform;
}

.lyric-hero-artist {
  display: flex;
  align-items: center;
  color: rgb(var(--s-cover) / 0.6);
  position: absolute;
}

/* 避免布局抖动：麦克风图标渐隐，文字向左平移，不改变真实容器布局 */
.lyric-hero-artist-icon {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  width: calc(var(--hero-base-font) * 1.2 + 6px);
  overflow: hidden;
  opacity: 1;
}

.lyric-hero-artist-text {
  display: inline-block;
  min-width: 0;
}

.lyric-hero-song-data.artist-transition-ready .lyric-hero-artist-icon {
  transition: opacity var(--hero-transition-duration, 0.5s) cubic-bezier(0.25, 1, 0.5, 1);
}

.lyric-hero-song-data.artist-transition-ready .lyric-hero-artist-text {
  transition: transform var(--hero-transition-duration, 0.5s) cubic-bezier(0.25, 1, 0.5, 1);
}

.lyric-hero-song-data.state-lyric .lyric-hero-artist-icon,
.lyric-hero-song-data.lyric .lyric-hero-artist-icon {
  opacity: 0;
}

.lyric-hero-song-data.state-lyric .lyric-hero-artist-text,
.lyric-hero-song-data.lyric .lyric-hero-artist-text {
  transform: translateX(calc(-1 * (var(--hero-base-font) * 1.2 + 6px)));
}

/* 字体样式统一固定为信息页的较大字号，靠父级 transform 缩放即可 */
.lyric-hero-title {
  font-size: calc(var(--hero-base-font) * 2);
  line-height: 1.25;
  font-weight: 600;
}

.lyric-hero-artist {
  font-size: calc(var(--hero-base-font) * 1.2);
}

.lyric-body {
  position: relative;
  min-height: 0;
  flex: 1;
  margin-inline: 8px;
  --lp-padding-x: 0.34em;
  --lp-line-padding: 0.4em 0.34em;
  /* Android WebView 对中文字体默认不做 weight 合成（只挑最接近的可用 weight），
     导致 700 / 900 在很多设备上视觉无差异，平板 700 看着粗、手机 700 看着不够粗。
     显式启用 weight & style 合成，让中间档（500/600/800）真正生效。 */
  font-synthesis: weight style;
  -webkit-font-synthesis: weight style;
  opacity: 0;
  transform: none;
  transition: opacity 0.28s ease 120ms;
  will-change: opacity;
  mask-image: linear-gradient(
    180deg,
    transparent 0%,
    rgb(0 0 0) 10%,
    rgb(0 0 0) 90%,
    transparent 100%
  );
}

.lyric-sheet-open .lyric-body {
  transform: none;
  opacity: 1;
}

.lyric-floating-controls {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 18;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 16px;
  height: calc(
    clamp(260px, 30vh, 320px) +
      var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px))
  );
  padding: 64px 36px
    calc(20px + var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px)));
  justify-content: flex-end;
  color: rgb(var(--s-cover));
  pointer-events: none;
  touch-action: manipulation;
  isolation: isolate;
}

.lyric-floating-controls::before,
.lyric-floating-controls::after {
  position: absolute;
  z-index: 0;
  content: "";
  pointer-events: none;
}

.lyric-floating-controls::before {
  inset: 0;
  background: linear-gradient(180deg, transparent 0%, rgb(var(--s-cover) / 0.06) 100%);
  opacity: 0.45;
}

.lyric-floating-controls::after {
  right: 0;
  bottom: 0;
  left: 0;
  height: 112px;
  background: none;
  opacity: 0;
}

.lyric-floating-controls > * {
  position: relative;
  z-index: 1;
  opacity: 1;
  filter: none;
  pointer-events: auto;
}

.lyric-controls-wake-shield {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 17;
  height: calc(
    clamp(112px, 16vh, 152px) +
      var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px))
  );
  pointer-events: auto;
  touch-action: manipulation;
}

.lyric-floating-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  width: 100%;
  pointer-events: none;
}

.lyric-floating-actions > * {
  pointer-events: auto;
}

.lyric-floating-controls.is-wake-blocking > * {
  pointer-events: none;
}

.lyric-floating-controls.is-transition-locking > * {
  pointer-events: none;
}

.lyric-floating-controls.is-transition-locking .lyric-page-toggle {
  pointer-events: auto;
}

.lyric-controls-enter-active {
  transition: opacity 430ms cubic-bezier(0.16, 1, 0.3, 1);
}

.lyric-controls-leave-active {
  transition: opacity 280ms cubic-bezier(0.4, 0, 1, 1);
}

.lyric-controls-enter-active::before,
.lyric-controls-enter-active::after {
  transition: opacity 520ms cubic-bezier(0.16, 1, 0.3, 1);
}

.lyric-controls-leave-active::before,
.lyric-controls-leave-active::after {
  transition: opacity 320ms cubic-bezier(0.4, 0, 1, 1);
}

.lyric-controls-enter-active .lyric-floating-progress {
  transition:
    opacity 320ms cubic-bezier(0.16, 1, 0.3, 1) 60ms,
    transform 320ms cubic-bezier(0.16, 1, 0.3, 1) 60ms;
}

.lyric-controls-enter-active .lyric-floating-buttons .s-button {
  transition:
    opacity 380ms cubic-bezier(0.16, 1, 0.3, 1),
    transform 380ms cubic-bezier(0.16, 1, 0.3, 1);
}

.lyric-controls-enter-active .lyric-floating-buttons .s-button:nth-child(1) {
  transition-delay: 100ms;
}

.lyric-controls-enter-active .lyric-floating-buttons .s-button:nth-child(2) {
  transition-delay: 150ms;
}

.lyric-controls-enter-active .lyric-floating-buttons .s-button:nth-child(3) {
  transition-delay: 200ms;
}

.lyric-controls-enter-active .lyric-floating-buttons .s-button:nth-child(4) {
  transition-delay: 250ms;
}

.lyric-controls-enter-active .lyric-floating-buttons .s-button:nth-child(5) {
  transition-delay: 300ms;
}

.lyric-controls-leave-active .lyric-floating-progress {
  transition:
    opacity 180ms cubic-bezier(0.4, 0, 1, 1),
    transform 180ms cubic-bezier(0.4, 0, 1, 1);
}

.lyric-controls-leave-active .lyric-floating-buttons .s-button {
  transition:
    opacity 160ms cubic-bezier(0.4, 0, 1, 1),
    transform 160ms cubic-bezier(0.4, 0, 1, 1);
}

.lyric-controls-enter-active,
.lyric-controls-leave-active,
.lyric-controls-enter-active::before,
.lyric-controls-leave-active::before,
.lyric-controls-enter-active::after,
.lyric-controls-leave-active::after,
.lyric-controls-enter-active .lyric-floating-progress,
.lyric-controls-leave-active .lyric-floating-progress,
.lyric-controls-enter-active .lyric-floating-buttons .s-button,
.lyric-controls-leave-active .lyric-floating-buttons .s-button {
  will-change: opacity, transform;
}

.lyric-controls-enter-from,
.lyric-controls-leave-to {
  opacity: 0;
}

.lyric-controls-enter-from::before,
.lyric-controls-leave-to::before,
.lyric-controls-enter-from::after,
.lyric-controls-leave-to::after {
  opacity: 0;
}

.lyric-controls-enter-from .lyric-floating-progress,
.lyric-controls-leave-to .lyric-floating-progress {
  opacity: 0;
  transform: translate3d(0, 10px, 0);
}

.lyric-controls-enter-from .lyric-floating-buttons .s-button,
.lyric-controls-leave-to .lyric-floating-buttons .s-button {
  opacity: 0;
  transform: translate3d(0, 14px, 0) scale(0.9);
}

/* 退出歌词页时如果底栏从隐藏变为显示，禁用位移滑入动画，仅保留透明度淡入，消除突兀的“顿挫感” */
.full-player-mobile[data-hero-close="true"] .lyric-controls-enter-active,
.full-player-mobile[data-hero-close="true"] .lyric-controls-enter-active::before,
.full-player-mobile[data-hero-close="true"] .lyric-controls-enter-active::after,
.full-player-mobile[data-hero-close="true"] .lyric-controls-enter-active .lyric-floating-progress,
.full-player-mobile[data-hero-close="true"]
  .lyric-controls-enter-active
  .lyric-floating-buttons
  .s-button {
  transition: opacity 320ms ease !important;
  transform: none !important;
}

.full-player-mobile[data-hero-close="true"] .lyric-controls-enter-from .lyric-floating-progress,
.full-player-mobile[data-hero-close="true"]
  .lyric-controls-enter-from
  .lyric-floating-buttons
  .s-button {
  transform: none !important;
}

.lyric-floating-progress {
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: auto;
  touch-action: pan-x;
}

.lyric-floating-time-row {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  color: rgb(var(--s-cover) / 0.58);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.lyric-floating-time-row > span:last-child {
  text-align: right;
}

.lyric-floating-quality {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 3px 9px;
  border-radius: 6px;
  background: rgb(var(--s-cover) / 0.12);
  color: rgb(var(--s-cover) / 0.84);
  font-weight: 600;
  line-height: 1.1;
  letter-spacing: 0.01em;
  user-select: none;
  transition:
    background-color 150ms ease,
    transform 150ms ease;
}

.lyric-floating-quality.is-switchable {
  cursor: pointer;
}

.lyric-floating-quality.is-switchable::after {
  content: "";
  position: absolute;
  inset: -3px -14px -10px -14px;
}

.lyric-floating-quality.is-switchable:active {
  background: rgb(var(--s-cover) / 0.22);
  transform: scale(0.95);
}

.lyric-floating-buttons {
  display: flex;
  align-items: center;
  align-self: center;
  justify-content: space-between;
  width: 100%;
  max-width: 420px;
  pointer-events: auto;
  touch-action: manipulation;
}

.lyric-floating-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  align-self: center;
  height: 34px;
  margin-top: -4px;
  flex-shrink: 0;
}

.lyric-floating-back {
  flex-shrink: 0;
  min-width: 86px;
}

.mobile-queue-trigger {
  position: relative;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border: 1px solid rgb(var(--s-cover) / 0.18);
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: rgb(var(--s-cover));
  background: rgb(var(--s-cover) / 0.08);
  backdrop-filter: blur(18px);
  opacity: 0.88;
  transition:
    opacity 180ms ease,
    background-color 180ms ease,
    border-color 180ms ease;
}

.mobile-queue-trigger.open,
.mobile-queue-trigger:active {
  border-color: rgb(var(--s-cover) / 0.34);
  background: rgb(var(--s-cover) / 0.16);
  opacity: 1;
}

.mobile-queue-panel {
  position: absolute;
  inset: calc(56px + var(--mobile-safe-top, var(--safe-area-top, 0px))) 28px
    calc(104px + var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px)));
  z-index: 32;
  overflow: hidden;
  color: rgb(var(--s-cover));
  pointer-events: auto;
  border: 1px solid rgb(var(--s-cover) / 0.1);
  border-radius: 30px;
  background:
    linear-gradient(180deg, rgb(var(--s-cover) / 0.08), transparent 34%),
    rgb(var(--s-surface) / 0.48);
  box-shadow:
    0 22px 60px rgb(0 0 0 / 0.22),
    inset 0 1px 0 rgb(var(--s-cover) / 0.08);
  backdrop-filter: blur(30px) saturate(1.25);
}

.mobile-queue-panel :deep(.queue-panel) {
  padding: 12px 6px 8px;
}

.mobile-queue-panel :deep(.queue-panel-header) {
  align-items: center;
  gap: 10px;
  padding: 0 6px 10px 10px;
}

.mobile-queue-panel :deep(.queue-panel-heading) {
  font-size: 22px;
  line-height: 1.05;
  margin: 0;
}

.mobile-queue-panel :deep(.queue-panel-actions) {
  gap: 8px;
}

.mobile-queue-panel :deep(.queue-panel-header .s-button) {
  width: 38px;
  height: 38px;
}

.mobile-queue-panel :deep(.sv-virtual-list) {
  margin-inline: 0;
  padding-inline: 6px;
}

.mobile-queue-panel :deep(.queue-panel-item-shell) {
  padding: 4px 6px;
}

.mobile-queue-panel :deep(.s-button) {
  z-index: 8;
  pointer-events: auto;
}

.lyric-floating-buttons .s-button {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background-color: transparent;
  box-shadow: none;
  transform: scale(1);
}

.lyric-floating-buttons .s-button > * {
  position: relative;
  z-index: 1;
}

.lyric-floating-buttons .s-button::before {
  position: absolute;
  inset: 0;
  z-index: 0;
  content: "";
  border-radius: inherit;
  background:
    radial-gradient(circle at 50% 35%, rgb(var(--s-cover) / 0.16), transparent 68%),
    rgb(var(--s-cover) / 0.08);
  box-shadow:
    0 10px 26px rgb(0 0 0 / 0.14),
    inset 0 1px 0 rgb(var(--s-cover) / 0.12);
  opacity: 0;
  transition:
    opacity 200ms ease,
    background-color 200ms ease;
}

.lyric-floating-buttons .s-button:nth-child(3) {
  background-color: transparent;
}

.lyric-floating-buttons .s-button:nth-child(3)::before {
  background:
    radial-gradient(circle at 50% 35%, rgb(var(--s-cover) / 0.22), transparent 70%),
    rgb(var(--s-cover) / 0.12);
  box-shadow:
    0 12px 34px rgb(0 0 0 / 0.18),
    0 0 28px rgb(var(--s-cover) / 0.12),
    inset 0 1px 0 rgb(var(--s-cover) / 0.16);
}

.lyric-floating-buttons .s-button:active::before {
  opacity: 1;
  background:
    radial-gradient(circle at 50% 35%, rgb(var(--s-cover) / 0.24), transparent 68%),
    rgb(var(--s-cover) / 0.16);
}

.lyric-entry-wrap {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 15;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  height: calc(
    clamp(200px, 22vh, 230px) +
      var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px))
  );
  padding-bottom: calc(
    24px + var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px))
  );
  pointer-events: auto;
  touch-action: manipulation;
}

.lyric-entry-bottom {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border: 1px solid rgb(var(--s-cover) / 0.18);
  border-radius: 999px;
  background: rgb(var(--s-cover) / 0.08);
  color: rgb(var(--s-cover) / 0.72);
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  transition:
    transform 180ms ease,
    color 180ms ease,
    background-color 180ms ease;
  touch-action: manipulation;
}

.lyric-entry-bottom:active {
  transform: scale(0.94);
  background: rgb(var(--s-cover) / 0.14);
  color: rgb(var(--s-cover) / 0.9);
}

.pad-portrait .cover-region:not(.has-together) {
  margin-top: calc(72px + var(--mobile-safe-top, var(--safe-area-top, 0px)));
  margin-bottom: 24px;
}

.pad-portrait .cover-region:not(.has-together) .cover-shell {
  width: clamp(
    240px,
    min(calc(var(--page-zoom-100vw, 100vw) * 0.72), calc(var(--page-zoom-100vh, 100vh) * 0.42)),
    520px
  );
}

.pad-portrait .info-page {
  padding-right: clamp(32px, calc(var(--page-zoom-100vw, 100vw) * 0.06), 56px);
  padding-left: clamp(32px, calc(var(--page-zoom-100vw, 100vw) * 0.06), 56px);
}

.pad-portrait .lyric-page {
  padding-top: calc(72px + var(--mobile-safe-top, var(--safe-area-top, 0px)));
  padding-bottom: calc(
    32px + var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px))
  );
}

.pad-portrait .lyric-body {
  margin-inline: var(--landscape-lyric-padding-x, 0px);
}

.pad-portrait .mobile-top-bar {
  height: calc(72px + var(--mobile-safe-top, var(--safe-area-top, 0px)));
  padding: var(--mobile-safe-top, var(--safe-area-top, 0px)) 32px 0;
}

/* ── 手机横屏：左右分栏布局 ── */
/* 顶栏对齐参考项目 PlayerMenu landscape：min-height 56px + padding 0 12px */
.phone-landscape .mobile-top-bar {
  height: calc(56px + var(--mobile-safe-top, var(--safe-area-top, 0px)));
  padding: var(--mobile-safe-top, var(--safe-area-top, 0px)) 20px 0;
  justify-content: space-between;
}

/* 内容区不画背景，由父级 PlayerBackground 提供（对齐参考项目 FullPlayerMobileLandscape 透明） */
.phone-landscape {
  color: rgb(var(--s-cover));
}

.landscape-layout {
  position: absolute;
  z-index: 1;
  top: calc(56px + var(--mobile-safe-top, var(--safe-area-top, 0px)));
  left: 0;
  right: 0;
  display: flex;
  flex-direction: row;
  width: auto;
  height: calc(
    100% - 56px - var(--mobile-safe-top, var(--safe-area-top, 0px)) - 45px -
      var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px))
  );
  align-items: center;
}

/* ── 全屏封面：封面铺满左栏并向右侧渐隐，歌词浮于其上 ── */
.landscape-layout.is-layout-fullCover .landscape-left {
  width: 52%;
  padding: 0;
  gap: 0;
  transform: none;
}

.landscape-layout.is-layout-fullCover .landscape-cover {
  width: 100%;
  max-width: none;
  height: 100%;
  aspect-ratio: auto;
  border-radius: 0;
  box-shadow: none;
}

/* ── 全屏歌词：封面缩为左侧小图，歌词占据更大空间 ── */
.landscape-layout.is-layout-fullLyric .landscape-left {
  width: 24%;
  transform: none;
}

.landscape-layout.is-layout-fullLyric .landscape-cover {
  width: 100%;
  max-width: 118px;
  border-radius: 12px;
}

.landscape-layout.is-layout-fullLyric .landscape-info {
  max-width: 170px;
}

.landscape-layout.is-layout-fullLyric .landscape-name {
  font-size: 15px;
}

.landscape-layout.is-layout-fullLyric .landscape-ar-line,
.landscape-layout.is-layout-fullLyric .landscape-album-line {
  font-size: 12px;
}

/* ── AM 风格：更大的圆角封面与更强的阴影 ── */
.landscape-layout.is-layout-apple .landscape-left {
  width: 42%;
  gap: 16px;
}

.landscape-layout.is-layout-apple .landscape-cover {
  width: 78%;
  max-width: 236px;
  border-radius: 20px;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.3);
}

.landscape-layout.is-layout-apple .landscape-info {
  max-width: 280px;
}

.landscape-left {
  position: relative;
  width: 38%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 8px 16px 6px;
  gap: 12px;
  transform: translateX(var(--landscape-cover-offset-x, 52px));
}

/* 一起听头像行：非全屏封面布局占用左栏顶部，全屏封面布局叠在封面之上 */
.landscape-audience {
  --together-avatar-size: clamp(28px, 9vh, 40px);
  flex-shrink: 0;
  opacity: 0;
  transform: translateY(-8px) scale(0.9);
  pointer-events: none;
  transition:
    opacity var(--together-duration) var(--together-easing),
    transform var(--together-duration) var(--together-easing);
}

.landscape-audience.is-visible {
  opacity: 1;
  transform: none;
}

.landscape-audience :deep(p) {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.3;
}

.landscape-audience.is-overlay {
  position: absolute;
  top: 10px;
  left: 0;
  right: 0;
  z-index: 2;
}

/* 头像行占位后封面收小，避免矮屏下把歌曲信息挤出左栏 */
.landscape-layout.is-layout-classic .landscape-left.has-together .landscape-cover,
.landscape-layout.is-layout-apple .landscape-left.has-together .landscape-cover {
  max-width: 176px;
}

.landscape-cover {
  width: 70%;
  max-width: 220px;
  aspect-ratio: 1 / 1;
  height: auto;
  flex-shrink: 0;
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.28);
  background-color: rgba(255, 255, 255, 0.06);
}

/* 重置 PlayerCover 内部圆角与阴影，由外层 .landscape-cover 统一提供 */
.landscape-cover :deep(> div) {
  border-radius: 0 !important;
  box-shadow: none !important;
}

.landscape-info {
  width: 100%;
  max-width: 260px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.landscape-name {
  font-size: 18px;
  font-weight: 600;
  line-height: 1.25;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.landscape-ar-line,
.landscape-album-line {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 14px;
  opacity: 0.75;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.landscape-ar-line .ar,
.landscape-album-line .album {
  overflow: hidden;
  text-overflow: ellipsis;
}

.landscape-album-line {
  font-size: 13px;
  opacity: 0.6;
}

/* 全屏封面：左栏封面向右渐隐，使歌词在封面上仍可读 */
.landscape-layout.is-layout-fullCover .landscape-cover :deep(> div) {
  mask-image: linear-gradient(
    to right,
    rgba(0, 0, 0, 1) 0%,
    rgba(0, 0, 0, 0.97) 55%,
    rgba(0, 0, 0, 0.86) 72%,
    rgba(0, 0, 0, 0.55) 86%,
    rgba(0, 0, 0, 0.18) 95%,
    rgba(0, 0, 0, 0) 100%
  );
}

.landscape-right {
  position: relative;
  flex: 1;
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  overflow: hidden;
  mix-blend-mode: var(--lyric-blend-mode, normal);
}

.landscape-right.is-queue-open .landscape-lyric-body {
  opacity: 0;
  pointer-events: none;
}

/* 正值收紧歌词内容，负值通过外边距向两侧扩展。 */
.landscape-right :deep(.am-lyric),
.landscape-right :deep(.amll-lyric-player),
.landscape-right :deep(.default-lyric),
.landscape-right :deep(.lyric-scroll-container) {
  box-sizing: border-box !important;
  padding-left: max(0px, var(--landscape-lyric-padding-x, 0px)) !important;
  padding-right: max(0px, var(--landscape-lyric-padding-x, 0px)) !important;
  margin-left: min(0px, var(--landscape-lyric-padding-x, 0px)) !important;
  margin-right: min(0px, var(--landscape-lyric-padding-x, 0px)) !important;
}

/* 横屏歌词顶部占位压缩为 80px，避免首行被顶栏遮挡 */
.landscape-right :deep(.lyric-scroll-container) .placeholder:first-child {
  height: 80px !important;
}

/* 横屏隐藏歌词浮动菜单 */
.landscape-right :deep(.lyric-menu) {
  display: none !important;
}

.landscape-lyric-body {
  position: relative;
  min-height: 0;
  flex: 1;
  opacity: 1;
  transition: opacity 240ms ease;
  --lp-padding-x: 0.42em;
  --lp-line-padding: 0.45em 0.42em;
  font-synthesis: weight style;
  -webkit-font-synthesis: weight style;
  mask-image: linear-gradient(
    180deg,
    transparent 0%,
    rgb(0 0 0) 10%,
    rgb(0 0 0) 90%,
    transparent 100%
  );
}

/* 横屏底栏：对齐参考项目 PlayerControl landscape 三列 grid */
.landscape-controls {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: calc(45px + var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px)));
  padding: 0 30px var(--mobile-safe-bottom, var(--android-fullscreen-safe-bottom, 0px));
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  align-items: center;
  gap: 0;
  z-index: 10;
}

.landscape-control-left,
.landscape-control-right {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 100%;
  padding-top: 6px;
  min-width: 0;
}

.landscape-control-left {
  justify-content: flex-start;
}

.landscape-control-right {
  justify-content: flex-end;
}

.landscape-control-right .menu-icon.open {
  background-color: rgb(var(--s-cover) / 0.16);
  opacity: 1;
}

.landscape-control-center {
  max-height: 45px;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0;
}

.landscape-progress {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 480px;
  height: 18px;
  font-size: 12px;
}

.landscape-time-text {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  opacity: 0.78;
  white-space: nowrap;
}

.landscape-buttons {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0;
  height: 38px;
}

/* menu-icon：40x40 方形圆角，对齐参考项目 PlayerMenu/PlayerControl 的 .menu-icon */
.menu-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  background: transparent;
  border-radius: 8px;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition:
    opacity 0.2s,
    background-color 0.2s,
    transform 0.14s ease-out;
  cursor: pointer;
  color: rgb(var(--s-cover));
  pointer-events: auto;
}

@media (hover: hover) and (pointer: fine) {
  .menu-icon:hover {
    transform: scale(1.05);
    background-color: rgb(var(--s-cover) / 0.14);
  }
}

.menu-icon:active {
  transform: scale(0.95);
}

.menu-icon.disabled {
  opacity: 0.4;
  pointer-events: none;
}

/* 顶栏左侧 menu-icon 默认半透明，open 状态全亮（对齐参考项目 PlayerMenu .left .menu-icon） */
.top-bar-left .menu-icon {
  opacity: 0.6;
}

.top-bar-left .menu-icon.open {
  opacity: 1;
}

@media (hover: hover) and (pointer: fine) {
  .top-bar-left .menu-icon:hover {
    opacity: 1;
  }
}

/* btn-icon：38x38 圆形，对齐参考项目 PlayerControl .btn-icon */
.btn-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  margin: 0 4px;
  transition:
    background-color 0.3s,
    transform 0.3s;
  cursor: pointer;
  color: rgb(var(--s-cover));
}

.landscape-buttons:not([data-playback-touch]) > .btn-icon:hover:not(:active) {
  transform: scale(1.1);
  background-color: rgb(var(--s-cover) / 0.14);
}

.btn-icon:active {
  background-color: rgb(var(--s-cover) / 0.14);
  transform: scale(1);
}

.btn-icon.disabled {
  opacity: 0.4;
  pointer-events: none;
}

/* play-pause：44x44 圆形 + cover 色背景，对齐参考项目 n-button.play-pause */
.btn-icon.play-pause {
  width: 44px;
  height: 44px;
  margin: 0 12px;
  background-color: rgb(var(--s-cover) / 0.14);
}

.landscape-buttons:not([data-playback-touch]) > .btn-icon.play-pause:hover,
.btn-icon.play-pause:active {
  background-color: rgb(var(--s-cover) / 0.2);
}

.btn-icon.play-pause.loading {
  opacity: 0.6;
  pointer-events: none;
}

.landscape-quality-pill {
  min-width: 42px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid rgb(var(--s-cover) / 0.36);
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 600;
  color: rgb(var(--s-cover));
  background: rgb(var(--s-cover) / 0.08);
}

.landscape-volume-panel {
  width: 48px;
  padding: 12px 10px 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: rgb(var(--s-cover));
}

.landscape-volume-slider {
  height: 120px;
}

.landscape-volume-value {
  border: 0;
  background: transparent;
  color: currentColor;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: 0.78;
  cursor: pointer;
}

.landscape-queue-trigger {
  position: relative;
}

.landscape-queue-badge {
  position: absolute;
  top: 2px;
  right: -8px;
  min-width: 24px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  color: rgb(var(--s-cover));
  background: rgb(var(--s-cover) / 0.2);
  backdrop-filter: blur(18px);
}

.landscape-queue-panel {
  position: absolute;
  inset: 0 max(20px, var(--landscape-lyric-padding-x, 0px));
  z-index: 4;
  overflow: hidden;
  color: rgb(var(--s-cover));
  pointer-events: auto;
}

/*
 * QueuePanel 内的 SButton 在 .landscape-right 这个 mix-blend-mode stacking context 内，
 * 理论上 z-4 已经足够在 .landscape-lyric-body 之上，但 Android WebView 上
 * 仍偶发收到 transparent 误判导致不响应 click。强制提升到 20 并明确 pointer-events。
 */
.landscape-queue-panel :deep(.s-button) {
  position: relative;
  z-index: 20;
  pointer-events: auto;
}

.landscape-queue-enter-active,
.landscape-queue-leave-active {
  transition:
    opacity 240ms ease,
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.landscape-queue-enter-from,
.landscape-queue-leave-to {
  opacity: 0;
  transform: translateX(18px) scale(0.98);
}

/* 顶栏左/右容器：恢复 pointer-events，避免被父级 pointer-events none 截断 */
.top-bar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: auto;
}

.top-bar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: auto;
}

/* 横屏底栏左列：让 QuickActionsMenu 的 trigger 对齐 menu-icon 40x40 方形圆角 */
.landscape-control-left :deep(.s-button) {
  width: 40px !important;
  height: 40px !important;
  border-radius: 8px !important;
}

/* QualityControl 沿用 .landscape-quality-pill 的视觉尺寸：28px 高度、圆角 9px */
.landscape-control-right :deep(.cursor-pointer) {
  min-width: 42px;
  height: 28px;
  padding: 0 10px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 600;
}

/* ── 横屏切换 Stagger 错开动画 ── */
@keyframes stagger-reveal-cover {
  from {
    opacity: 0;
    transform: scale(0.96);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes stagger-reveal-title {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes stagger-reveal-lyric {
  from {
    opacity: 0;
    transform: translateX(20px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

@keyframes stagger-reveal-control {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes stagger-leave-cover {
  from {
    opacity: 1;
    transform: scale(1);
  }
  to {
    opacity: 0;
    transform: scale(0.96);
  }
}

@keyframes stagger-leave-title {
  from {
    opacity: 1;
    transform: translateY(0);
  }
  to {
    opacity: 0;
    transform: translateY(-8px);
  }
}

@keyframes stagger-leave-lyric {
  from {
    opacity: 1;
    transform: translateX(0);
  }
  to {
    opacity: 0;
    transform: translateX(-20px);
  }
}

@keyframes stagger-leave-control {
  from {
    opacity: 1;
    transform: translateY(0);
  }
  to {
    opacity: 0;
    transform: translateY(12px);
  }
}

/* 入场揭幕：cover 即刻，title 延迟 80ms，lyric 延迟 120ms，control 延迟 160ms */
[data-orientation-phase="enter-revealing"] [data-stagger="cover"] {
  animation: stagger-reveal-cover 200ms cubic-bezier(0.22, 1, 0.36, 1) 0ms forwards;
}
[data-orientation-phase="enter-revealing"] [data-stagger="title"] {
  animation: stagger-reveal-title 220ms cubic-bezier(0.22, 1, 0.36, 1) 80ms forwards;
}
[data-orientation-phase="enter-revealing"] [data-stagger="lyric"] {
  animation: stagger-reveal-lyric 260ms cubic-bezier(0.22, 1, 0.36, 1) 120ms forwards;
}
[data-orientation-phase="enter-revealing"] [data-stagger="control"] {
  animation: stagger-reveal-control 220ms cubic-bezier(0.22, 1, 0.36, 1) 160ms forwards;
}

/* 出场收起：cover 即刻，title 延迟 20ms，lyric 延迟 40ms，control 延迟 60ms */
[data-orientation-phase="exit-collapsing"] [data-stagger="cover"] {
  animation: stagger-leave-cover 180ms cubic-bezier(0.22, 1, 0.36, 1) 0ms forwards;
}
[data-orientation-phase="exit-collapsing"] [data-stagger="title"] {
  animation: stagger-leave-title 180ms cubic-bezier(0.22, 1, 0.36, 1) 20ms forwards;
}
[data-orientation-phase="exit-collapsing"] [data-stagger="lyric"] {
  animation: stagger-leave-lyric 200ms cubic-bezier(0.22, 1, 0.36, 1) 40ms forwards;
}
[data-orientation-phase="exit-collapsing"] [data-stagger="control"] {
  animation: stagger-leave-control 180ms cubic-bezier(0.22, 1, 0.36, 1) 60ms forwards;
}

@media (prefers-reduced-motion: reduce) {
  [data-orientation-phase] [data-stagger] {
    animation: none !important;
  }
}
</style>
