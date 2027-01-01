<script setup lang="ts">
import { isAndroid } from "@/services/bridge";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useUserStore } from "@/stores/user";
import * as player from "@/core/player";
import { onUnmounted, shallowRef, type Component } from "vue";
import AbLoopDialog from "@/components/modals/AbLoopDialog.vue";
import EqualizerDialog from "@/components/modals/EqualizerDialog.vue";
import AutoCloseDialog from "@/components/modals/AutoCloseDialog.vue";
import SpeedDialog from "@/components/modals/SpeedDialog.vue";
import IconLucideRepeat2 from "~icons/lucide/repeat-2";
import IconLucideSliders from "~icons/lucide/sliders-horizontal";
import IconLucideClock from "~icons/lucide/clock";
import IconLucideGauge from "~icons/lucide/gauge";
import IconLucideMoreHorizontal from "~icons/lucide/more-horizontal";
import IconLucideAudioWaveform from "~icons/lucide/audio-waveform";
import IconLucideHighlighter from "~icons/lucide/highlighter";
import IconLucideCloud from "~icons/lucide/cloud";
import IconLucideVolume2 from "~icons/lucide/volume-2";
import IconLucideShuffle from "~icons/lucide/shuffle";
import IconLucideRepeat from "~icons/lucide/repeat";
import IconSpHeartMode from "~icons/sp/heart-mode";
import IconLucideALargeSmall from "~icons/lucide/a-large-small";
import IconLucideScaling from "~icons/lucide/scaling";
import IconLucideWaves from "~icons/lucide/waves";
import IconLucideImage from "~icons/lucide/image";
import IconLucideEyeOff from "~icons/lucide/eye-off";
import IconLucideDroplet from "~icons/lucide/droplet";
import IconLucideMinus from "~icons/lucide/minus";
import IconLucidePlus from "~icons/lucide/plus";
import IconLucideHeadphones from "~icons/lucide/headphones";
import {
  useTogetherDialog,
  useTogetherActive,
  useTogetherEnabled,
} from "@/composables/useTogetherDialog";
import { useTogetherStore } from "@/stores/together";
import { useHeartMode } from "@/composables/useHeartMode";

const props = withDefaults(
  defineProps<{
    /** 外观变体：mobile 为移动端顶部圆形按钮；control 为桌面工具栏按钮 */
    variant?: "mobile" | "control";
    /** 封面主题（仅 control 变体生效，决定按钮与面板配色） */
    cover?: boolean;
    /** 手机横屏模式：切换到横屏专属歌词字号与布局调节 */
    landscape?: boolean;
    /** 平板模式：显示平板歌词边距调节 */
    tablet?: boolean;
    /** 自定义触发图标（默认「更多」三点，AM 等布局可换成区分度更高的图标） */
    icon?: Component;
    /** 在快捷面板中显示随机/循环模式与音量加减（AM 竖屏播放器专用） */
    showPlaybackModes?: boolean;
    /** 在快捷面板顶部显示 AB 循环/均衡器/定时关闭/播放速度入口（经典竖屏播放器专用） */
    showPlaybackTools?: boolean;
    /** 自定义弹出层水平对齐（默认跟随 variant 推断） */
    sideAlign?: "start" | "center" | "end";
  }>(),
  {
    variant: "mobile",
    cover: false,
    landscape: false,
    tablet: false,
    icon: undefined,
    showPlaybackModes: false,
    showPlaybackTools: false,
    sideAlign: undefined,
  },
);

const emit = defineEmits<{
  (e: "update:open", value: boolean): void;
  (e: "update:toolOpen", value: boolean): void;
}>();

const { t } = useI18n();
const media = useMediaStore();
const status = useStatusStore();
const settings = useSettingsStore();
const togetherDialog = useTogetherDialog();
const together = useTogetherStore();
const togetherEnabled = useTogetherEnabled();
const togetherActive = useTogetherActive();

/** 打开一起听面板并收起当前弹层；未开启功能时没有入口 */
const openTogether = (): void => {
  open.value = false;
  emit("update:open", false);
  togetherDialog.show();
};

const isMobile = computed(() => props.variant === "mobile");
const isLandscape = computed(() => props.landscape === true);
const isTablet = computed(() => props.tablet === true);
const lyricPaddingLabel = computed(() =>
  isLandscape.value ? t("quickToggle.landscapeLyricPadding") : t("quickToggle.lyricPadding"),
);
/**
 * 横屏模式下 trigger 位于屏幕底部最左列，`align="end"` 会让 220px 面板
 * 向左扩展并越过屏幕左边缘，同时遮挡右侧歌词。
 * 这里强制改用 `top-start`：面板从 trigger 上方左对齐展开，向右扩展 220px，
 * 远离歌词区（歌词从 38% 屏幕宽度开始）。
 */
const popoverSide = computed(() => {
  if (isLandscape.value) return "top";
  return isMobile.value ? "bottom" : "top";
});
const popoverAlign = computed(() => {
  if (props.sideAlign) return props.sideAlign;
  if (isLandscape.value) return "start";
  return isMobile.value ? "start" : "end";
});
const liquidGlassEnabled = computed(() => settings.appearance.advancedEffects);
/** 高性能（液态玻璃）开启时切到浅色毛玻璃面板与深色文字配色，否则保持原封面黑底/白底 */
const popoverCover = computed(
  () => !liquidGlassEnabled.value && (isMobile.value ? true : props.cover),
);

const triggerButtonType = computed(() =>
  isMobile.value ? "cover" : props.cover ? "cover" : "default",
);
const triggerButtonSize = computed(() => 40);
const triggerIconSize = computed(() => (isMobile.value ? 22 : 22));
const triggerMutedClass = computed(() =>
  isMobile.value ? "text-cover/70" : props.cover ? "text-cover" : "text-on-surface-variant",
);

const open = ref(false);

/** 音频频谱开关 */
const spectrum = computed<boolean>({
  get: () => settings.player.enableSpectrum,
  set: (v) => {
    settings.player.enableSpectrum = v;
  },
});

/** 频谱算法方案：pc 对齐桌面端；android 保留原生 */
const spectrumAlgorithm = computed<"pc" | "android">({
  get: () => settings.player.spectrumAlgorithm,
  set: (v) => {
    settings.player.spectrumAlgorithm = v;
  },
});

/** 逐词效果开关 */
const wordHighlight = computed<boolean>({
  get: () => settings.lyric.enableWordHighlight,
  set: (v) => {
    settings.lyric.enableWordHighlight = v;
  },
});

/** 在线 TTML 歌词开关（system 字段，走 IPC 落盘） */
const onlineTTML = computed<boolean>({
  get: () => settings.system.lyric.enableOnlineTTMLLyric,
  set: (v) => {
    settings.setSystem("lyric.enableOnlineTTMLLyric", v);
  },
});

/** 动态封面开关：接口需登录态，未登录时禁用 */
const dynamicCover = computed<boolean>({
  get: () => settings.player.dynamicCover,
  set: (v) => {
    settings.player.dynamicCover = v;
  },
});
const dynamicCoverDisabled = computed<boolean>(() => !useUserStore().isLoggedIn);

/** 音量（0-1） */
const volumePercent = computed(() => Math.round(status.volume * 100));

/** 歌词字号 */
const FONT_SIZE_MIN = 24;
const FONT_SIZE_MAX = 100;
const FONT_SIZE_STEP = 2;
const LANDSCAPE_FONT_SIZE_MIN = 16;
const LANDSCAPE_FONT_SIZE_MAX = 40;
const LANDSCAPE_FONT_SIZE_STEP = 1;
const LANDSCAPE_COVER_OFFSET_MIN = -80;
const LANDSCAPE_COVER_OFFSET_MAX = 80;
const LANDSCAPE_COVER_OFFSET_STEP = 2;
const LANDSCAPE_LYRIC_PADDING_MIN = -120;
const LANDSCAPE_LYRIC_PADDING_MAX = 120;
const LANDSCAPE_LYRIC_PADDING_STEP = 2;

const clampValue = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const lyricFontSizeLabel = computed(() =>
  isLandscape.value ? t("quickToggle.fontSizeLandscape") : t("quickToggle.fontSize"),
);
const lyricFontSizeValue = computed<number>({
  get: () => (isLandscape.value ? settings.lyric.fontSizeLandscape : settings.lyric.fontSize),
  set: (value) => {
    if (isLandscape.value) {
      settings.lyric.fontSizeLandscape = value;
    } else {
      settings.lyric.fontSize = value;
    }
  },
});
const lyricFontSizeMin = computed(() =>
  isLandscape.value ? LANDSCAPE_FONT_SIZE_MIN : FONT_SIZE_MIN,
);
const lyricFontSizeMax = computed(() =>
  isLandscape.value ? LANDSCAPE_FONT_SIZE_MAX : FONT_SIZE_MAX,
);
const lyricFontSizeStep = computed(() =>
  isLandscape.value ? LANDSCAPE_FONT_SIZE_STEP : FONT_SIZE_STEP,
);

const decFontSize = (): void => {
  lyricFontSizeValue.value = clampValue(
    lyricFontSizeValue.value - lyricFontSizeStep.value,
    lyricFontSizeMin.value,
    lyricFontSizeMax.value,
  );
};
const incFontSize = (): void => {
  lyricFontSizeValue.value = clampValue(
    lyricFontSizeValue.value + lyricFontSizeStep.value,
    lyricFontSizeMin.value,
    lyricFontSizeMax.value,
  );
};
const adjustLandscapeCoverOffset = (delta: number): void => {
  settings.lyric.landscapeCoverOffsetX = clampValue(
    settings.lyric.landscapeCoverOffsetX + delta,
    LANDSCAPE_COVER_OFFSET_MIN,
    LANDSCAPE_COVER_OFFSET_MAX,
  );
};
const adjustLandscapeLyricPadding = (delta: number): void => {
  settings.lyric.landscapeLyricPaddingX = clampValue(
    settings.lyric.landscapeLyricPaddingX + delta,
    LANDSCAPE_LYRIC_PADDING_MIN,
    LANDSCAPE_LYRIC_PADDING_MAX,
  );
};

/** 歌词渲染方式：默认 / AMLL / Kotlin（Kotlin 仅 Android） */
type LyricRenderMode = "default" | "amll" | "kotlin";

const renderMode = computed<LyricRenderMode>(() => {
  if (settings.lyric.engine === "amll") return "amll";
  if (isAndroid && settings.lyric.engine === "kotlin") return "kotlin";
  return "default";
});

const setRenderMode = (mode: LyricRenderMode): void => {
  if (mode === "amll") {
    settings.lyric.engine = "amll";
  } else if (mode === "kotlin") {
    settings.lyric.engine = "kotlin";
    settings.setSystem("androidLyric.renderMode", "kotlin");
  } else {
    settings.lyric.engine = "physics";
    settings.setSystem("androidLyric.renderMode", "legacy");
  }
};

/** 弹簧效果（仅 AMLL 引擎时启用） */
const amllSpringDisabled = computed(() => renderMode.value !== "amll");
const amllSpring = computed<boolean>({
  get: () => settings.lyric.useAMSpring,
  set: (v) => {
    settings.lyric.useAMSpring = v;
  },
});

/** AMLL 动态背景（枚举字段 playerBgType 派生） */
const amllDynamicBg = computed<boolean>({
  get: () => settings.player.playerBgType === "animation",
  set: (v) => {
    settings.player.playerBgType = v ? "animation" : "blur";
    // 打开 AMLL 动态背景时同步开启背景跳动，关闭时不联动
    if (v) {
      settings.player.playerBgBeat = true;
    }
  },
});

/** 隐藏已播放 */
const hidePassed = computed<boolean>({
  get: () => settings.lyric.hidePassedLines,
  set: (v) => {
    settings.lyric.hidePassedLines = v;
  },
});

/** 歌词模糊 */
const lyricBlur = computed<boolean>({
  get: () => settings.lyric.enableBlur,
  set: (v) => {
    settings.lyric.enableBlur = v;
  },
});

/** 自适应字号（手机横屏使用独立固定字号，不提供该开关） */
const adaptiveFontSize = computed<boolean>({
  get: () => settings.lyric.adaptiveFontSize,
  set: (v) => {
    settings.lyric.adaptiveFontSize = v;
  },
});

/** Android 返回键关闭面板 */
const onPopoverOpenChange = (val: boolean): void => {
  open.value = val;
  emit("update:open", val);
};

// 仅经典竖屏经 showPlaybackTools 显式开启，横屏与桌面仍由 Toolbar 提供入口。
type PlaybackToolKey = "abLoop" | "equalizer" | "autoClose" | "speed";
const playbackTools = [
  { key: "abLoop", label: "abLoop.title", icon: IconLucideRepeat2, dialog: AbLoopDialog },
  { key: "equalizer", label: "equalizer.title", icon: IconLucideSliders, dialog: EqualizerDialog },
  { key: "autoClose", label: "autoClose.title", icon: IconLucideClock, dialog: AutoCloseDialog },
  { key: "speed", label: "speed.title", icon: IconLucideGauge, dialog: SpeedDialog },
] as const;
const hasTrack = computed(() => Boolean(media.track));
const isToolDisabled = (key: PlaybackToolKey): boolean => {
  if (key === "abLoop") return !hasTrack.value || togetherActive.value;
  if (key === "speed") return togetherActive.value;
  return false;
};
const toolDialog = shallowRef<Component>();
const toolOpen = ref(false);
const setToolOpen = (val: boolean): void => {
  if (toolOpen.value === val) return;
  toolOpen.value = val;
  emit("update:toolOpen", val);
};
const openTool = (tool: (typeof playbackTools)[number]): void => {
  if (isToolDisabled(tool.key)) return;
  // 先上报工具弹窗已开启再收起快捷面板，保持父层 overlay 态连续，防止竖屏歌词页 3s 自动隐藏卸载弹窗
  toolDialog.value = tool.dialog;
  setToolOpen(true);
  onPopoverOpenChange(false);
};
onUnmounted(() => {
  if (toolOpen.value) {
    toolOpen.value = false;
    emit("update:toolOpen", false);
  }
});

/** 音量滑块变化 */
const onVolumeChange = (val: number): void => {
  player.setVolume(val);
};

/** 随机播放开关状态（AM 竖屏播放器快捷面板） */
const shuffleOn = computed({
  get: () => status.shuffleMode === "on",
  set: () => {
    player.toggleShuffleMode();
  },
});

/** 心动模式开关（进入走推荐接口拉取队列，退出保留当前队列继续播放） */
const { enterHeartMode } = useHeartMode();
const heartModeOn = computed({
  get: () => status.heartMode,
  set: (enabled: boolean) => {
    if (enabled) void enterHeartMode();
    else player.exitHeartMode();
  },
});

/** 音量按步进微调（AM 竖屏播放器快捷面板） */
const adjustVolume = (delta: number): void => {
  const next = Math.round((status.volume + delta) * 100) / 100;
  void player.setVolume(Math.min(1, Math.max(0, next)));
};
</script>

<template>
  <SPopover
    v-model:open="open"
    :side="popoverSide"
    :align="popoverAlign"
    :side-offset="8"
    trigger="click"
    :cover="popoverCover"
    content-class="!p-0 w-[236px] quick-actions-popover"
    @update:open="onPopoverOpenChange"
  >
    <template #trigger>
      <SButton
        :type="triggerButtonType"
        variant="ghost"
        circle
        :size="triggerButtonSize"
        :class="triggerMutedClass"
        :aria-label="t('quickToggle.trigger')"
      >
        <template #icon>
          <component :is="icon ?? IconLucideMoreHorizontal" :size="triggerIconSize" />
        </template>
      </SButton>
    </template>

    <div class="qa-panel" :class="popoverCover ? 'qa-panel--cover' : 'qa-panel--plain'">
      <template v-if="props.showPlaybackTools">
        <div class="grid grid-cols-2 gap-1 px-2 pt-1 shrink-0">
          <button
            v-for="tool in playbackTools"
            :key="tool.key"
            type="button"
            class="qa-tool"
            aria-haspopup="dialog"
            :disabled="isToolDisabled(tool.key)"
            @click.stop="openTool(tool)"
          >
            <component :is="tool.icon" :size="16" class="shrink-0" aria-hidden="true" />
            <span class="truncate">{{ t(tool.label) }}</span>
          </button>
        </div>
        <div class="qa-divider" />
      </template>
      <!-- AM 竖屏播放器专属播放控制组：随机、循环与独立音量统一收进快捷控制面板 -->
      <template v-if="showPlaybackModes">
        <div class="qa-group">
          <div class="qa-group-title">{{ t("am.player.playbackControls") }}</div>

          <div v-if="!status.fmMode && !status.heartMode" class="qa-row">
            <div class="qa-row-label">
              <IconLucideShuffle :size="18" class="qa-row-icon" />
              <span>{{ t("player.shuffleMode.on") }}</span>
            </div>
            <SSwitch v-model="shuffleOn" class="qa-switch" :round="false" />
          </div>
          <div v-if="!status.fmMode" class="qa-row">
            <div class="qa-row-label">
              <IconSpHeartMode :size="18" class="qa-row-icon" />
              <span>{{ t("home.quickActions.heartMode.title") }}</span>
            </div>
            <SSwitch v-model="heartModeOn" class="qa-switch" :round="false" />
          </div>
          <div v-if="!status.fmMode" class="qa-row">
            <div class="qa-row-label">
              <IconLucideRepeat :size="18" class="qa-row-icon" />
              <span>{{ t("am.player.repeat") }}</span>
            </div>
            <SButton
              :type="popoverCover ? 'cover' : 'default'"
              variant="secondary"
              size="small"
              round
              @click="player.cycleRepeatMode()"
            >
              {{ t(`player.repeatMode.${status.repeatMode}`) }}
            </SButton>
          </div>

          <div class="qa-row qa-row--column">
            <div class="qa-row-head">
              <div class="qa-row-label">
                <IconLucideVolume2 :size="18" class="qa-row-icon" />
                <span>{{ t("quickToggle.volume") }}</span>
              </div>
              <div class="qa-stepper">
                <SButton
                  :type="popoverCover ? 'cover' : 'default'"
                  variant="ghost"
                  circle
                  size="small"
                  :disabled="status.volume <= 0"
                  :aria-label="t('am.player.volumeDown')"
                  @click="adjustVolume(-0.05)"
                >
                  <template #icon><IconLucideMinus :size="14" /></template>
                </SButton>
                <span class="qa-stepper-value">{{ volumePercent }}%</span>
                <SButton
                  :type="popoverCover ? 'cover' : 'default'"
                  variant="ghost"
                  circle
                  size="small"
                  :disabled="status.volume >= 1"
                  :aria-label="t('am.player.volumeUp')"
                  @click="adjustVolume(0.05)"
                >
                  <template #icon><IconLucidePlus :size="14" /></template>
                </SButton>
              </div>
            </div>
            <SSlider
              :model-value="status.volume"
              :min="0"
              :max="1"
              :step="0.01"
              :thumb-size="14"
              :track-height="4"
              :cover="popoverCover"
              @change="onVolumeChange"
            />
          </div>
        </div>
        <div class="qa-divider" />
      </template>

      <!-- 一起听入口：各播放器布局共用此菜单 -->
      <div v-if="togetherEnabled" class="qa-group">
        <div class="qa-group-title">{{ t("together.title") }}</div>
        <button type="button" class="qa-row qa-row--action" @click="openTogether">
          <span class="qa-row-label">
            <IconLucideHeadphones :size="18" class="qa-row-icon" />
            <span>{{ t(togetherActive ? "together.viewRoom" : "together.inviteFriend") }}</span>
          </span>
          <span v-if="togetherActive" class="qa-row-value">
            {{ t(`together.status.${together.snapshot.status}`) }}
          </span>
        </button>
      </div>
      <div v-if="togetherEnabled" class="qa-divider" />

      <!-- 快捷开关组 -->
      <div class="qa-group">
        <div class="qa-group-title">{{ t("quickToggle.group.quick") }}</div>

        <div class="qa-row qa-row--column qa-row--collapsible">
          <div class="qa-row-head">
            <div class="qa-row-label">
              <IconLucideAudioWaveform :size="18" class="qa-row-icon" />
              <span>{{ t("quickToggle.spectrum") }}</span>
            </div>
            <SSwitch v-model="spectrum" class="qa-switch" :round="false" />
          </div>
          <div v-if="spectrum" class="qa-sub-options">
            <SButton
              :type="popoverCover ? 'cover' : 'default'"
              :variant="spectrumAlgorithm === 'pc' ? 'tertiary' : 'ghost'"
              size="small"
              round
              class="qa-sub-btn"
              @click="spectrumAlgorithm = 'pc'"
            >
              {{ t("quickToggle.spectrumPc") }}
            </SButton>
            <SButton
              :type="popoverCover ? 'cover' : 'default'"
              :variant="spectrumAlgorithm === 'android' ? 'tertiary' : 'ghost'"
              size="small"
              round
              class="qa-sub-btn"
              @click="spectrumAlgorithm = 'android'"
            >
              {{ t("quickToggle.spectrumAndroid") }}
            </SButton>
          </div>
        </div>

        <div class="qa-row">
          <div class="qa-row-label">
            <IconLucideHighlighter :size="18" class="qa-row-icon" />
            <span>{{ t("quickToggle.wordHighlight") }}</span>
          </div>
          <SSwitch v-model="wordHighlight" class="qa-switch" :round="false" />
        </div>

        <div class="qa-row">
          <div class="qa-row-label">
            <IconLucideImage :size="18" class="qa-row-icon" />
            <span>{{ t("quickToggle.dynamicCover") }}</span>
          </div>
          <SSwitch
            v-model="dynamicCover"
            class="qa-switch"
            :round="false"
            :disabled="dynamicCoverDisabled"
          />
        </div>

        <div class="qa-row">
          <div class="qa-row-label">
            <IconLucideCloud :size="18" class="qa-row-icon" />
            <span>{{ t("quickToggle.onlineTTML") }}</span>
          </div>
          <SSwitch v-model="onlineTTML" class="qa-switch" :round="false" />
        </div>

        <!-- 音量（AM 竖屏播放器的音量已放入顶部播放控制组） -->
        <div v-if="!showPlaybackModes" class="qa-row qa-row--column">
          <div class="qa-row-head">
            <div class="qa-row-label">
              <IconLucideVolume2 :size="18" class="qa-row-icon" />
              <span>{{ t("quickToggle.volume") }}</span>
            </div>
            <span class="qa-row-value">{{ volumePercent }}%</span>
          </div>
          <SSlider
            :model-value="status.volume"
            :min="0"
            :max="1"
            :step="0.01"
            :thumb-size="14"
            :track-height="4"
            :cover="popoverCover"
            @change="onVolumeChange"
          />
        </div>

        <div v-if="!isLandscape" class="qa-row">
          <div class="qa-row-label">
            <IconLucideScaling :size="18" class="qa-row-icon" />
            <span>{{ t("quickToggle.adaptiveFontSize") }}</span>
          </div>
          <SSwitch v-model="adaptiveFontSize" class="qa-switch" :round="false" />
        </div>

        <!-- 歌词字号 -->
        <div class="qa-row qa-row--column">
          <div class="qa-row-head">
            <div class="qa-row-label">
              <IconLucideALargeSmall :size="18" class="qa-row-icon" />
              <span>{{ lyricFontSizeLabel }}</span>
            </div>
            <div class="qa-stepper">
              <SButton
                :type="popoverCover ? 'cover' : 'default'"
                variant="ghost"
                circle
                size="small"
                :disabled="lyricFontSizeValue <= lyricFontSizeMin"
                @click="decFontSize"
              >
                <template #icon><IconLucideMinus :size="14" /></template>
              </SButton>
              <span class="qa-stepper-value">{{ lyricFontSizeValue }}</span>
              <SButton
                :type="popoverCover ? 'cover' : 'default'"
                variant="ghost"
                circle
                size="small"
                :disabled="lyricFontSizeValue >= lyricFontSizeMax"
                @click="incFontSize"
              >
                <template #icon><IconLucidePlus :size="14" /></template>
              </SButton>
            </div>
          </div>
        </div>

        <div v-if="isLandscape" class="qa-row qa-row--column">
          <div class="qa-row-head">
            <div class="qa-row-label">
              <IconLucideImage :size="18" class="qa-row-icon" />
              <span>{{ t("quickToggle.landscapeCoverOffset") }}</span>
            </div>
            <div class="qa-stepper">
              <SButton
                :type="popoverCover ? 'cover' : 'default'"
                variant="ghost"
                circle
                size="small"
                :disabled="settings.lyric.landscapeCoverOffsetX <= LANDSCAPE_COVER_OFFSET_MIN"
                @click="adjustLandscapeCoverOffset(-LANDSCAPE_COVER_OFFSET_STEP)"
              >
                <template #icon><IconLucideMinus :size="14" /></template>
              </SButton>
              <span class="qa-stepper-value">{{ settings.lyric.landscapeCoverOffsetX }}</span>
              <SButton
                :type="popoverCover ? 'cover' : 'default'"
                variant="ghost"
                circle
                size="small"
                :disabled="settings.lyric.landscapeCoverOffsetX >= LANDSCAPE_COVER_OFFSET_MAX"
                @click="adjustLandscapeCoverOffset(LANDSCAPE_COVER_OFFSET_STEP)"
              >
                <template #icon><IconLucidePlus :size="14" /></template>
              </SButton>
            </div>
          </div>
        </div>

        <div v-if="isLandscape || isTablet" class="qa-row qa-row--column">
          <div class="qa-row-head">
            <div class="qa-row-label">
              <IconLucideALargeSmall :size="18" class="qa-row-icon" />
              <span>{{ lyricPaddingLabel }}</span>
            </div>
            <div class="qa-stepper">
              <SButton
                :type="popoverCover ? 'cover' : 'default'"
                variant="ghost"
                circle
                size="small"
                :disabled="settings.lyric.landscapeLyricPaddingX <= LANDSCAPE_LYRIC_PADDING_MIN"
                @click="adjustLandscapeLyricPadding(-LANDSCAPE_LYRIC_PADDING_STEP)"
              >
                <template #icon><IconLucideMinus :size="14" /></template>
              </SButton>
              <span class="qa-stepper-value">{{ settings.lyric.landscapeLyricPaddingX }}</span>
              <SButton
                :type="popoverCover ? 'cover' : 'default'"
                variant="ghost"
                circle
                size="small"
                :disabled="settings.lyric.landscapeLyricPaddingX >= LANDSCAPE_LYRIC_PADDING_MAX"
                @click="adjustLandscapeLyricPadding(LANDSCAPE_LYRIC_PADDING_STEP)"
              >
                <template #icon><IconLucidePlus :size="14" /></template>
              </SButton>
            </div>
          </div>
        </div>
      </div>

      <div class="qa-divider" />

      <!-- AMLL 效果组 -->
      <div class="qa-group">
        <div class="qa-group-title">{{ t("quickToggle.group.amll") }}</div>

        <div class="qa-row qa-row--column">
          <div class="qa-row-head qa-row-head--stack">
            <div class="qa-segmented qa-segmented--full">
              <SButton
                :type="popoverCover ? 'cover' : 'default'"
                :variant="renderMode === 'default' ? 'tertiary' : 'ghost'"
                size="small"
                round
                @click="setRenderMode('default')"
              >
                {{ t("quickToggle.renderModeDefault") }}
              </SButton>
              <SButton
                :type="popoverCover ? 'cover' : 'default'"
                :variant="renderMode === 'amll' ? 'tertiary' : 'ghost'"
                size="small"
                round
                @click="setRenderMode('amll')"
              >
                {{ t("quickToggle.renderModeAmll") }}
              </SButton>
              <SButton
                v-if="isAndroid"
                :type="popoverCover ? 'cover' : 'default'"
                :variant="renderMode === 'kotlin' ? 'tertiary' : 'ghost'"
                size="small"
                round
                @click="setRenderMode('kotlin')"
              >
                {{ t("quickToggle.renderModeKotlin") }}
              </SButton>
            </div>
          </div>
          <div v-if="renderMode === 'amll'" class="qa-hint">
            {{ t("quickToggle.amllEngineWarning") }}
          </div>
        </div>

        <div class="qa-row">
          <div class="qa-row-label">
            <IconLucideWaves :size="18" class="qa-row-icon" />
            <span>{{ t("quickToggle.amllSpring") }}</span>
          </div>
          <SSwitch
            v-model="amllSpring"
            class="qa-switch"
            :round="false"
            :disabled="amllSpringDisabled"
          />
        </div>

        <div class="qa-row">
          <div class="qa-row-label">
            <IconLucideImage :size="18" class="qa-row-icon" />
            <span>{{ t("quickToggle.amllDynamicBg") }}</span>
          </div>
          <SSwitch v-model="amllDynamicBg" class="qa-switch" :round="false" />
        </div>

        <div class="qa-row">
          <div class="qa-row-label">
            <IconLucideEyeOff :size="18" class="qa-row-icon" />
            <span>{{ t("quickToggle.hidePassed") }}</span>
          </div>
          <SSwitch v-model="hidePassed" class="qa-switch" :round="false" />
        </div>

        <div class="qa-row">
          <div class="qa-row-label">
            <IconLucideDroplet :size="18" class="qa-row-icon" />
            <span>{{ t("quickToggle.lyricBlur") }}</span>
          </div>
          <SSwitch v-model="lyricBlur" class="qa-switch" :round="false" />
        </div>
      </div>
    </div>
  </SPopover>
  <component :is="toolDialog" v-if="toolDialog" :open="toolOpen" @update:open="setToolOpen" />
</template>

<style scoped>
.qa-tool {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  min-height: 44px;
  padding: 6px 8px;
  border: 0;
  border-radius: 10px;
  background: color-mix(in srgb, currentColor 8%, transparent);
  color: inherit;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

.qa-tool:not(:disabled):active {
  background: color-mix(in srgb, currentColor 16%, transparent);
}

.qa-tool:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.qa-panel {
  width: 236px;
  padding: 4px 0;
  display: flex;
  flex-direction: column;
  gap: 0;
  font-size: 13px;
  line-height: 1.4;
  max-height: min(calc(var(--page-zoom-100vh, 100vh) * 0.48), 360px);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none; /* Firefox */
  -ms-overflow-style: none; /* IE/Edge */
}

.qa-panel::-webkit-scrollbar {
  display: none; /* Chrome/Safari/Opera */
}

.qa-panel::-webkit-scrollbar-thumb {
  border-radius: 2px;
  background-color: rgb(128 128 128 / 0.3);
}

.qa-panel::-webkit-scrollbar-track {
  background-color: transparent;
}

.qa-group {
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}

.qa-group-title {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  opacity: 0.5;
  padding: 4px 8px 2px;
}

.qa-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 34px;
  padding: 0 8px;
  border-radius: 6px;
  transition: background-color 0.15s;
}

.qa-row > .qa-switch {
  flex-shrink: 0;
  margin-right: -4px;
  transform: scale(0.82);
  transform-origin: right center;
}

.qa-row--column {
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  height: auto;
  padding: 6px 8px 8px;
}

.qa-row--action {
  width: 100%;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.qa-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.qa-row-head--stack {
  align-items: stretch;
  flex-direction: column;
  gap: 6px;
}

.qa-row-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  min-width: 0;
}

.qa-row-label span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex-shrink: 1;
}

.qa-row-icon {
  opacity: 0.7;
  flex-shrink: 0;
}

.qa-row-value {
  font-size: 11px;
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
  min-width: 32px;
  text-align: right;
}

.qa-stepper {
  display: flex;
  align-items: center;
  gap: 6px;
}

.qa-stepper-value {
  min-width: 28px;
  text-align: center;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.qa-segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  align-self: flex-end;
}

.qa-segmented--full {
  align-self: stretch;
  display: flex;
  justify-content: stretch;
}

.qa-segmented--full > :deep(*) {
  flex: 1 1 0;
  min-width: 0;
}

.qa-sub-options {
  display: flex;
  gap: 4px;
  padding: 0 8px 2px 32px;
}

.qa-sub-btn {
  flex: 1 1 0;
  min-width: 0;
}

.qa-hint {
  font-size: 11px;
  line-height: 1.5;
  opacity: 0.55;
  padding: 0 8px 4px 32px;
}

.qa-divider {
  height: 1px;
  margin: 4px 0;
  opacity: 0.12;
  background: currentColor;
}

/* 封面主题配色 */
.qa-panel--cover {
  color: rgb(255 255 255 / 0.9);
}

.qa-panel--cover .qa-row:hover {
  background: rgb(255 255 255 / 0.06);
}

.qa-panel--cover .qa-group-title {
  color: rgb(255 255 255 / 0.5);
}

/* 普通主题配色 */
.qa-panel--plain {
  color: var(--s-on-surface, currentColor);
}

.qa-panel--plain .qa-row:hover {
  background: var(--s-surface-variant / 0.3, rgb(0 0 0 / 0.04));
}

.qa-panel--plain .qa-group-title {
  color: var(--s-on-surface-variant, currentColor);
}

/* 安卓触摸设备移除 hover 背景变化 */
:global(html.is-android .qa-row:hover) {
  background: transparent;
}

/* 高性能（液态玻璃）模式下快捷面板内按钮跟随全局材质：去硬边、柔和底色与细腻内高光 */
html[data-advanced-effects] .qa-panel :deep(.s-button) {
  border-color: transparent !important;
  background-color: rgb(var(--s-on-surface) / 0.055) !important;
  box-shadow: var(--advanced-raised-shadow);
}

html[data-advanced-effects] .qa-panel :deep(.s-button:not(:disabled):active) {
  background-color: rgb(var(--s-on-surface) / 0.11) !important;
}
</style>
