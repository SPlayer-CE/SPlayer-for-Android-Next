<script setup lang="ts">
import type { Artist } from "@shared/types/player";
import type { LyricFormat } from "@shared/types/lyrics";
import type { LyricSourcePreference } from "@/types/settings";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useFavorite } from "@/composables/useFavorite";
import { useTimeFormat } from "@/composables/useTimeFormat";
import { useProgressLyric } from "@/composables/useProgressLyric";
import { usePlaylistPicker } from "@/composables/usePlaylistPicker";
import { useDownload } from "@/composables/useDownload";
import { useTrackMenu } from "@/composables/useTrackMenu";
import { setPlayerExpanded } from "@/services/playerTransition";
import { getValidArtists } from "@shared/utils/track";
import {
  canNavigateToResource,
  navigateToResource,
  type ResourceNavigationTarget,
} from "@/utils/navigate";
import * as player from "@/core/player";
import { playbackPointers } from "@/components/player/playbackPointers";
import PlayerCover from "./shared/PlayerCover.vue";
import PlayerLyric from "./shared/PlayerLyric.vue";
import QuickActionsMenu from "@/components/player/QuickActionsMenu.vue";
import PlaylistPickerDialog from "@/components/modals/PlaylistPickerDialog.vue";
import IconLucideEllipsisVertical from "~icons/lucide/ellipsis-vertical";
import IconLucideSlidersHorizontal from "~icons/lucide/sliders-horizontal";
import IconLucideLanguages from "~icons/lucide/languages";
import IconSpAmPlay from "~icons/sp/am-play";
import IconSpAmPause from "~icons/sp/am-pause";
import IconSpAmRewind from "~icons/sp/am-rewind";
import IconSpAmForward from "~icons/sp/am-forward";
import IconSpAmStar from "~icons/sp/am-star";
import IconSpAmStarFilled from "~icons/sp/am-star-filled";
import IconSpAmLyrics from "~icons/sp/am-lyrics";
import IconLucideChevronDown from "~icons/lucide/chevron-down";
import IconSpAmPlaylist from "~icons/sp/am-playlist";

const { t } = useI18n();
const status = useStatusStore();
const settings = useSettingsStore();
const media = useMediaStore();
const fav = useFavorite();
const { isPlaying, isLoading, position, duration } = storeToRefs(status);
const { timeDisplay, toggleTimeFormat } = useTimeFormat();
const { snapToNearestLyric } = useProgressLyric();

const displayTrack = computed(() => media.track ?? status.currentTrack);
const hasTrack = computed(() => !!displayTrack.value);
const artists = computed(() => getValidArtists(displayTrack.value?.artists));
const hasLyric = computed(() => media.parsedLyric.length > 0 || media.lyricLoading);

/** 当前页签：封面 or 歌词（同步到 store 以兼容壳层屏幕常亮逻辑） */
const page = ref<"info" | "lyric">(
  status.mobileFullPlayerPage === "lyric" && hasLyric.value ? "lyric" : "info",
);

watch(page, (value) => {
  status.mobileFullPlayerPage = value;
  status.showLyric = value === "lyric";
  lyricOptionsOpen.value = false;
  // 进入歌词页先展示底部控制栏并计时自动隐藏；封面页常驻不隐藏
  lyricBarsHidden.value = false;
  if (value === "lyric") armLyricBarIdle();
  else clearTimeout(barIdleTimer);
});

/** 歌词页底部控制栏闲置自动隐藏（对齐壳层自动沉浸节奏，且跟随 autoImmersive 开关） */
const LYRIC_BARS_IDLE_MS = 3000;
const lyricBarsHidden = ref(false);
let barIdleTimer: ReturnType<typeof setTimeout> | undefined;

/** 弹窗/菜单/队列或快捷面板打开期间不收起，避免正在操作的控件消失 */
const hasOpenOverlay = (): boolean =>
  status.mobileQueueOpen ||
  lyricOptionsOpen.value ||
  !!document.querySelector(
    '[role="menu"][data-state="open"], [role="dialog"][data-state="open"], [role="listbox"][data-state="open"]',
  );

const clearBarIdleTimer = (): void => {
  if (barIdleTimer !== undefined) {
    clearTimeout(barIdleTimer);
    barIdleTimer = undefined;
  }
};

const armLyricBarIdle = (): void => {
  clearBarIdleTimer();
  if (page.value !== "lyric" || lyricBarsHidden.value || !settings.player.autoImmersive) return;
  barIdleTimer = setTimeout(() => {
    if (page.value !== "lyric") return;
    if (hasOpenOverlay()) {
      armLyricBarIdle();
      return;
    }
    lyricBarsHidden.value = true;
  }, LYRIC_BARS_IDLE_MS);
};

const showLyricBars = (): void => {
  lyricBarsHidden.value = false;
  armLyricBarIdle();
};

/** 控制栏隐藏后原生歌词层已放行触摸，轻点屏幕任意非按钮区域唤出并重计时 */
const onPlayerRootClick = (e: MouseEvent): void => {
  if (!lyricBarsHidden.value || page.value !== "lyric") return;
  const target = e.target as HTMLElement | null;
  if (target?.closest("button, a, input, .s-slider, [role='slider']")) return;
  showLyricBars();
};

watch(
  () => settings.player.autoImmersive,
  (enabled) => {
    if (!enabled) {
      clearBarIdleTimer();
      lyricBarsHidden.value = false;
    } else {
      armLyricBarIdle();
    }
  },
);

onBeforeUnmount(clearBarIdleTimer);

const switchPage = (target: "info" | "lyric"): void => {
  if (target === "lyric" && !hasLyric.value) return;
  page.value = target;
};

const collapse = (): void => {
  setPlayerExpanded(false);
};

/** 界面最顶端下滑收起手势的最大起始纵坐标（占视口高度约 17%，上限 140 CSS px） */
const topPullMaxY = (): number => Math.min(140, window.innerHeight * 0.17);
let pullStartX = 0;
let pullStartY = 0;
let pullTracking = false;

const onPlayerTouchStart = (e: TouchEvent): void => {
  const touch = e.touches[0];
  if (!touch) return;
  const target = e.target as HTMLElement | null;
  pullTracking =
    touch.clientY <= topPullMaxY() &&
    !target?.closest("button, input, .s-slider, [role='slider'], [data-no-pull]");
  pullStartX = touch.clientX;
  pullStartY = touch.clientY;
};

const onPlayerTouchEnd = (e: TouchEvent): void => {
  if (!pullTracking) return;
  pullTracking = false;
  const touch = e.changedTouches[0];
  if (!touch) return;
  const deltaY = touch.clientY - pullStartY;
  const deltaX = touch.clientX - pullStartX;
  if (deltaY >= 80 && deltaY > Math.abs(deltaX) * 1.5) collapse();
};

const onSeekDragEnd = (value: number): void => {
  player.seek(snapToNearestLyric(value));
};

const {
  open: pickerOpen,
  tracks: pickerTracks,
  mode: pickerMode,
  openPicker,
} = usePlaylistPicker();
const { enqueue: enqueueDownload } = useDownload();
const { items: menuItems, handleSelect: onMenuSelect } = useTrackMenu(toRef(media, "track"), {
  hidePlayActions: true,
  onAddToPlaylist: (track) => openPicker([track]),
  onDownload: (track, quality) => void enqueueDownload(track, { quality }),
});

const artistTarget = (artist: Artist): ResourceNavigationTarget => ({
  type: "artist",
  source: displayTrack.value?.source,
  id: artist.id,
  name: artist.name,
});

const goToArtist = (artist: Artist): void => {
  if (navigateToResource(artistTarget(artist))) setPlayerExpanded(false);
};

const toggleTranslation = (): void => {
  settings.lyric.showTranslation = !settings.lyric.showTranslation;
};

/** 歌词来源与格式偏好切换：写回 lyric 设置后由 loader 的偏好监听自动重新匹配当前歌词 */
const lyricOptionsOpen = ref(false);
const lyricSourceChoices = computed<{ value: LyricSourcePreference; label: string }[]>(() => [
  { value: "auto", label: t("settings.lyricSourcePreference.auto") },
  { value: "qqmusic", label: t("settings.lyricSourcePreference.qqmusic") },
  { value: "kugou", label: t("settings.lyricSourcePreference.kugou") },
  { value: "netease", label: t("settings.lyricSourcePreference.netease") },
  { value: "self", label: t("settings.lyricSourcePreference.self") },
]);
const lyricFormatChoices: { value: LyricFormat; label: string }[] = [
  { value: "ttml", label: "TTML" },
  { value: "qrc", label: "QRC" },
  { value: "krc", label: "KRC" },
  { value: "yrc", label: "YRC" },
  { value: "lrc", label: "LRC" },
];
const preferredFormat = computed(() => settings.lyric.lyricFormatOrder[0]);
const currentLyricFormatLabel = computed(
  () => media.activeLyric?.format.toUpperCase() ?? t("am.player.lyrics"),
);

const selectLyricFormat = (format: LyricFormat): void => {
  settings.lyric.lyricFormatOrder = [
    format,
    ...settings.lyric.lyricFormatOrder.filter((item) => item !== format),
  ];
  if (format === "ttml") settings.system.lyric.enableOnlineTTMLLyric = true;
};

/** 共享悬浮封面：封面页居中、歌词页缩小停靠左上角，仅用 transform 做 FLIP 过渡避免重排 */
const rootRef = ref<HTMLElement | null>(null);
const infoCoverAnchorRef = ref<HTMLElement | null>(null);
const lyricCoverAnchorRef = ref<HTMLElement | null>(null);
const coverBase = ref<{ x: number; y: number; size: number } | null>(null);
const coverScale = ref(1);
const coverTransform = ref("translate3d(0px, 0px, 0) scale(1)");
const coverTransitionReady = ref(false);
let coverRafId = 0;

/** 视觉矩形换算为根容器内部未缩放坐标（抵消 #app 的 pageZoom 缩放） */
const toRootLocalRect = (rect: DOMRect, rootRect: DOMRect, factor: number) => ({
  x: (rect.left - rootRect.left) * factor,
  y: (rect.top - rootRect.top) * factor,
  size: rect.width * factor,
});

const updateCoverPosition = (): void => {
  const rootEl = rootRef.value;
  const base = coverBase.value;
  if (!rootEl || !base) return;
  const targetEl = page.value === "lyric" ? lyricCoverAnchorRef.value : infoCoverAnchorRef.value;
  if (!targetEl) return;
  const rootRect = rootEl.getBoundingClientRect();
  const factor = rootRect.width ? rootEl.offsetWidth / rootRect.width : 1;
  const target = toRootLocalRect(targetEl.getBoundingClientRect(), rootRect, factor);
  const scale = target.size / base.size;
  coverScale.value = scale;
  coverTransform.value = `translate3d(${target.x - base.x}px, ${target.y - base.y}px, 0) scale(${scale})`;
};

const syncCoverTransform = (animate: boolean): void => {
  updateCoverPosition();
  if (!animate) {
    coverTransitionReady.value = false;
    cancelAnimationFrame(coverRafId);
    coverRafId = requestAnimationFrame(() => {
      coverTransitionReady.value = true;
    });
  } else {
    coverTransitionReady.value = true;
  }
};

/** 底栏高度过渡期间锚点随布局移动，逐帧跟随使悬浮封面最终准确落在槽位上 */
let coverFollowRaf = 0;
const startCoverFollow = (durationMs: number): void => {
  cancelAnimationFrame(coverFollowRaf);
  const until = performance.now() + durationMs;
  const step = (): void => {
    updateCoverPosition();
    if (performance.now() < until) coverFollowRaf = requestAnimationFrame(step);
    else coverFollowRaf = 0;
  };
  coverFollowRaf = requestAnimationFrame(step);
};

const measureCoverBase = (): void => {
  const rootEl = rootRef.value;
  const anchorEl = infoCoverAnchorRef.value;
  if (!rootEl || !anchorEl) return;
  const rootRect = rootEl.getBoundingClientRect();
  const factor = rootRect.width ? rootEl.offsetWidth / rootRect.width : 1;
  coverBase.value = toRootLocalRect(anchorEl.getBoundingClientRect(), rootRect, factor);
  syncCoverTransform(false);
  startCoverFollow(360);
};

watch(page, async () => {
  await nextTick();
  syncCoverTransform(true);
  startCoverFollow(380);
});

/** 歌词页底部控制栏隐藏时连占位一起收起，让歌词视口延伸至屏幕底部安全区上方 */
const bottomBarInnerRef = ref<HTMLElement | null>(null);
const bottomBarFullHeight = ref(0);
const bottomBarCollapsed = computed(() => page.value === "lyric" && lyricBarsHidden.value);
let bottomBarObserver: ResizeObserver | null = null;

watch(bottomBarCollapsed, () => startCoverFollow(340));

/** 测量内部自然高度：不随外层 height/padding 收起动画变化，避免把过渡中间值当成目标高度 */
const measureBottomBar = (): void => {
  const el = bottomBarInnerRef.value;
  if (!el) return;
  bottomBarFullHeight.value = el.offsetHeight;
};

const bottomBarStyle = computed(() => ({
  height: bottomBarCollapsed.value
    ? "0px"
    : bottomBarFullHeight.value > 0
      ? `${bottomBarFullHeight.value}px`
      : undefined,
}));

onMounted(() => {
  measureCoverBase();
  measureBottomBar();
  if (bottomBarInnerRef.value) {
    bottomBarObserver = new ResizeObserver(measureBottomBar);
    bottomBarObserver.observe(bottomBarInnerRef.value);
  }
  window.addEventListener("resize", measureCoverBase);
});

onBeforeUnmount(() => {
  bottomBarObserver?.disconnect();
  bottomBarObserver = null;
  window.removeEventListener("resize", measureCoverBase);
  cancelAnimationFrame(coverRafId);
  cancelAnimationFrame(coverFollowRaf);
});

const coverFloatStyle = computed(() => {
  const base = coverBase.value;
  if (!base) return { opacity: "0" };
  const radius = page.value === "lyric" ? 10 / coverScale.value : 12;
  return {
    left: `${base.x}px`,
    top: `${base.y}px`,
    width: `${base.size}px`,
    height: `${base.size}px`,
    borderRadius: `${radius}px`,
    transformOrigin: "0 0",
    transform: coverTransform.value,
    transition: coverTransitionReady.value
      ? "transform 0.45s cubic-bezier(0.22, 1, 0.36, 1), border-radius 0.45s ease"
      : "none",
  };
});
</script>

<template>
  <div
    ref="rootRef"
    class="am-mobile-player absolute inset-0 flex flex-col text-cover overflow-hidden select-none"
    :data-page="page"
    @touchstart.passive="onPlayerTouchStart"
    @touchend.passive="onPlayerTouchEnd"
    @click="onPlayerRootClick"
    @mousemove.passive="armLyricBarIdle"
  >
    <!-- 顶部区域：封面页留纯净氛围背景（供顶部下拉收起）；歌词页压缩为带小封面的信息条 -->
    <div
      v-if="page === 'lyric'"
      class="shrink-0 flex items-center gap-3 px-5 pb-3"
      :style="{ paddingTop: 'calc(var(--safe-area-top,0px) + 16px)' }"
    >
      <!-- 左上角小封面槽位：封面本体由共享悬浮封面停靠填充 -->
      <div ref="lyricCoverAnchorRef" class="size-14 shrink-0" aria-hidden="true" />
      <div class="am-lyric-meta-in flex-1 min-w-0">
        <div class="truncate text-base font-semibold text-cover leading-snug">
          {{ displayTrack?.title }}
        </div>
        <div class="truncate text-sm text-cover/65 mt-0.5">
          <template v-if="artists.length">
            <template v-for="(artist, index) in artists" :key="`${artist.id ?? ''}-${index}`">
              <span
                :class="canNavigateToResource(artistTarget(artist)) ? 'cursor-pointer' : ''"
                @click="goToArtist(artist)"
              >
                {{ artist.name }}
              </span>
              <template v-if="index < artists.length - 1">{{ " & " }}</template>
            </template>
          </template>
          <template v-else>{{ t("playlist.unknownArtist") }}</template>
        </div>
      </div>
      <div class="am-lyric-meta-in flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          class="size-10 rounded-full inline-flex items-center justify-center bg-cover/14 text-cover border-none cursor-pointer disabled:opacity-40"
          :disabled="!hasTrack || !fav.isSupported(displayTrack)"
          :aria-label="t('am.player.like')"
          @click="fav.toggle(displayTrack)"
        >
          <IconSpAmStarFilled v-if="fav.isLiked(displayTrack)" class="size-4.5" />
          <IconSpAmStar v-else class="size-4.5" />
        </button>
        <SDropdownMenu
          v-if="media.track"
          :items="menuItems"
          cover
          side="bottom"
          align="end"
          @select="onMenuSelect"
        >
          <template #trigger>
            <button
              type="button"
              class="size-10 rounded-full inline-flex items-center justify-center bg-cover/14 text-cover border-none cursor-pointer"
              :aria-label="t('am.player.more')"
            >
              <IconLucideEllipsisVertical class="size-4.5" />
            </button>
          </template>
        </SDropdownMenu>
      </div>
    </div>
    <div v-else class="shrink-0" :style="{ height: 'calc(var(--safe-area-top,0px) + 28px)' }" />

    <!-- 封面 / 歌词叠放切换区 -->
    <div class="flex-1 min-h-0 relative">
      <!-- 封面页大封面位置锚点（常驻 DOM 供测量，实际封面由共享悬浮层绘制） -->
      <div class="absolute inset-0 flex items-center justify-center px-8 pb-3">
        <div
          ref="infoCoverAnchorRef"
          class="w-[min(calc(var(--page-zoom-100vw,100vw)*0.75),calc(var(--page-zoom-100vh,100vh)*0.45))] aspect-square"
          aria-hidden="true"
        />
      </div>
      <!-- 歌词页：底部控制栏收起后留白同步退让到底部安全区上方，原生歌词画布随之延伸 -->
      <div
        class="absolute inset-0 flex flex-col px-2 pb-5 transition-[opacity,padding-bottom] duration-300"
        :class="page === 'lyric' ? 'opacity-100' : 'opacity-0 pointer-events-none'"
        :style="
          bottomBarCollapsed
            ? { paddingBottom: 'calc(var(--safe-area-bottom,0px) + 20px)' }
            : undefined
        "
      >
        <PlayerLyric
          :visible="page === 'lyric' && !lyricOptionsOpen"
          :interactive="!lyricBarsHidden"
          :lock-anchor-height="bottomBarCollapsed"
        />
      </div>
    </div>

    <!-- 底部共享控制区：歌词页闲置隐藏时占位同步收起，避免释放出的底部区域无歌词可绘制 -->
    <div
      class="shrink-0 overflow-hidden transition-[height,opacity,transform] duration-300 ease-out"
      :class="
        bottomBarCollapsed
          ? 'opacity-0 translate-y-4 pointer-events-none'
          : 'opacity-100 translate-y-0'
      "
      :style="bottomBarStyle"
    >
      <div
        ref="bottomBarInnerRef"
        class="px-7 pt-1"
        :style="{ paddingBottom: 'calc(var(--safe-area-bottom,0px) + 20px)' }"
      >
        <!-- 固定高度槽位：封面页为歌名/歌手+星标/三点，歌词页为左侧翻译切换钮，切页时下方进度与播放键不跳动 -->
        <div class="h-16 flex items-center">
          <template v-if="page === 'info'">
            <div class="flex-1 min-w-0 pr-3">
              <SMarquee fit class="max-w-full text-[22px] font-semibold leading-tight text-cover">
                {{ displayTrack?.title }}
              </SMarquee>
              <div class="truncate text-base text-cover/65 mt-1">
                <template v-if="artists.length">
                  <template v-for="(artist, index) in artists" :key="`${artist.id ?? ''}-${index}`">
                    <span
                      :class="canNavigateToResource(artistTarget(artist)) ? 'cursor-pointer' : ''"
                      @click="goToArtist(artist)"
                    >
                      {{ artist.name }}
                    </span>
                    <template v-if="index < artists.length - 1">{{ " & " }}</template>
                  </template>
                </template>
                <template v-else>{{ t("playlist.unknownArtist") }}</template>
              </div>
            </div>
            <div class="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                class="size-11 rounded-full inline-flex items-center justify-center bg-cover/14 text-cover border-none cursor-pointer disabled:opacity-40"
                :disabled="!hasTrack || !fav.isSupported(displayTrack)"
                :aria-label="t('am.player.like')"
                @click="fav.toggle(displayTrack)"
              >
                <IconSpAmStarFilled v-if="fav.isLiked(displayTrack)" class="size-5" />
                <IconSpAmStar v-else class="size-5" />
              </button>
              <SDropdownMenu
                v-if="media.track"
                :items="menuItems"
                cover
                side="top"
                align="end"
                @select="onMenuSelect"
              >
                <template #trigger>
                  <button
                    type="button"
                    class="size-11 rounded-full inline-flex items-center justify-center bg-cover/14 text-cover border-none cursor-pointer"
                    :aria-label="t('am.player.more')"
                  >
                    <IconLucideEllipsisVertical class="size-5" />
                  </button>
                </template>
              </SDropdownMenu>
            </div>
          </template>
          <template v-else>
            <button
              type="button"
              class="size-11 rounded-xl inline-flex items-center justify-center border-none cursor-pointer transition-colors"
              :class="
                settings.lyric.showTranslation
                  ? 'bg-cover/35 text-cover'
                  : 'bg-cover/15 text-cover/75'
              "
              :aria-label="t('am.player.translation')"
              @click="toggleTranslation"
            >
              <IconLucideLanguages class="size-5" />
            </button>
            <button
              type="button"
              class="ml-auto h-10 px-3.5 rounded-full inline-flex items-center gap-1.5 bg-cover/14 text-cover border-none cursor-pointer text-xs font-semibold tracking-wide active:bg-cover/25 transition-colors"
              :aria-label="t('settings.lyricSourcePreference.label')"
              @click="lyricOptionsOpen = true"
            >
              <span>{{ currentLyricFormatLabel }}</span>
              <IconLucideChevronDown class="size-3.5 opacity-70" />
            </button>
          </template>
        </div>

        <!-- 进度条与剩余时间 -->
        <div class="mt-2.5">
          <SSlider
            :model-value="position"
            :min="0"
            :max="duration"
            :step="100"
            :track-height="5"
            :hover-track-height="12"
            :always-show-thumb="false"
            cover
            @drag-end="onSeekDragEnd"
          />
          <div
            class="mt-1.5 flex items-center justify-between text-xs font-medium tabular-nums text-cover/55 cursor-pointer select-none"
            @click="toggleTimeFormat"
          >
            <span>{{ timeDisplay[0] }}</span>
            <span>{{ timeDisplay[1] }}</span>
          </div>
        </div>

        <!-- 三键主播放控制：上一曲 / 播放暂停 / 下一曲 -->
        <div class="mt-3 flex items-center justify-between px-6 text-cover" v-on="playbackPointers">
          <button
            type="button"
            class="size-14 rounded-full inline-flex items-center justify-center bg-transparent text-cover border-none cursor-pointer disabled:opacity-40"
            :disabled="!hasTrack"
            :aria-label="t('player.prev')"
            @click="player.prevTrack()"
          >
            <IconSpAmRewind class="size-14" />
          </button>
          <button
            type="button"
            class="size-20 rounded-full inline-flex items-center justify-center bg-transparent text-cover border-none cursor-pointer disabled:opacity-40"
            :disabled="!hasTrack && !isLoading"
            :aria-label="t('am.player.playPause')"
            @click="player.togglePlay()"
          >
            <SLoading v-if="isLoading" class="size-10" />
            <SIconSwap v-else :active="isPlaying" class="size-14">
              <template #on><IconSpAmPause class="size-14" /></template>
              <template #off><IconSpAmPlay class="size-14" /></template>
            </SIconSwap>
          </button>
          <button
            type="button"
            class="size-14 rounded-full inline-flex items-center justify-center bg-transparent text-cover border-none cursor-pointer disabled:opacity-40"
            :disabled="!hasTrack"
            :aria-label="t('player.next')"
            @click="player.nextTrack()"
          >
            <IconSpAmForward class="size-14" />
          </button>
        </div>

        <!-- 底部三槽位工具行：左歌词气泡、中安卓快捷控制面板、右播放队列 -->
        <div class="mt-3 flex items-center justify-between px-7">
          <button
            type="button"
            class="size-11 rounded-xl inline-flex items-center justify-center border-none cursor-pointer transition-colors disabled:opacity-35"
            :class="page === 'lyric' ? 'bg-cover/25 text-cover' : 'bg-transparent text-cover'"
            :disabled="!hasLyric"
            :aria-label="t('am.player.lyrics')"
            @click="switchPage(page === 'lyric' ? 'info' : 'lyric')"
          >
            <IconSpAmLyrics class="size-6" />
          </button>

          <div
            class="am-qa-trigger size-11 rounded-xl inline-flex items-center justify-center text-cover"
          >
            <QuickActionsMenu
              variant="control"
              cover
              show-playback-modes
              side-align="center"
              :icon="IconLucideSlidersHorizontal"
            />
          </div>

          <button
            type="button"
            class="size-11 inline-flex items-center justify-center bg-transparent text-cover border-none cursor-pointer"
            :aria-label="t('am.player.queue')"
            @click="status.mobileQueueOpen = true"
          >
            <IconSpAmPlaylist class="size-6" />
          </button>
        </div>
      </div>
    </div>

    <!-- 共享悬浮封面：点大封面滑入歌词页左上角，点小封面滑回封面页居中 -->
    <div
      class="absolute left-0 top-0 z-20 overflow-hidden shadow-[0_22px_50px_rgba(0,0,0,0.26)] cursor-pointer"
      :style="coverFloatStyle"
      role="button"
      :aria-label="t('am.player.cover')"
      @click="switchPage(page === 'info' ? 'lyric' : 'info')"
    >
      <PlayerCover class="size-full" />
    </div>

    <PlaylistPickerDialog v-model:open="pickerOpen" :mode="pickerMode" :tracks="pickerTracks" />

    <!-- 歌词来源与格式偏好弹窗 -->
    <SDialog
      v-model:open="lyricOptionsOpen"
      :title="t('am.player.lyrics')"
      width="min(90vw, 380px)"
      max-width="92vw"
      cover
      prevent-open-auto-focus
    >
      <div class="space-y-4 pt-1">
        <div>
          <div class="text-xs font-medium text-cover/60 mb-2">
            {{ t("settings.lyricSourcePreference.label") }}
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="opt in lyricSourceChoices"
              :key="opt.value"
              type="button"
              class="px-3 h-9 rounded-full border-none text-xs font-medium cursor-pointer transition-colors"
              :class="
                settings.lyric.lyricSourcePreference === opt.value
                  ? 'bg-cover/30 text-cover font-semibold'
                  : 'bg-cover/10 text-cover/75 active:bg-cover/20'
              "
              @click="settings.lyric.lyricSourcePreference = opt.value"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>
        <div>
          <div class="text-xs font-medium text-cover/60 mb-2">
            {{ t("settings.lyricFormatOrder.label") }}
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="opt in lyricFormatChoices"
              :key="opt.value"
              type="button"
              class="px-3.5 h-9 rounded-full border-none text-xs font-semibold cursor-pointer transition-colors"
              :class="
                preferredFormat === opt.value
                  ? 'bg-cover/30 text-cover'
                  : 'bg-cover/10 text-cover/75 active:bg-cover/20'
              "
              @click="selectLyricFormat(opt.value)"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>
      </div>
    </SDialog>
  </div>
</template>

<style scoped>
.am-qa-trigger :deep(button) {
  width: 100%;
  height: 100%;
  background: transparent !important;
  color: inherit !important;
  box-shadow: none !important;
}

/* 歌词页歌名与右侧按钮错开封面飞行前段再淡入，避免被滑动中的封面短暂遮住 */
.am-lyric-meta-in {
  animation: am-lyric-meta-in 0.28s ease-out 0.16s both;
}

@keyframes am-lyric-meta-in {
  from {
    opacity: 0;
    transform: translate3d(-4px, 0, 0);
  }
  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}
</style>
