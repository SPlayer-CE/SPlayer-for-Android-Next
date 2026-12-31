import { computed, nextTick, reactive, ref } from "vue";
import { enableAutoUnmount, shallowMount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FullPlayerMobile from "./FullPlayerMobile.vue";

enableAutoUnmount(afterEach);

const mocks = await vi.hoisted(async () => {
  const { ref: createRef } = await import("vue");
  return {
    responsive: {
      isAndroidTablet: createRef(false),
      isAndroidPhone: createRef(true),
      isPortrait: createRef(true),
      isPhoneLandscape: createRef(false),
      height: createRef(840),
    },
    media: {
      track: createRef<{
        id: number;
        title: string;
        artists: { name: string }[];
        cover: string;
      } | null>({
        id: 1,
        title: "Song",
        artists: [{ name: "Artist" }],
        cover: "",
      }),
      parsedLyric: createRef<unknown[]>([{ startTime: 0, text: "line" }]),
      lyricLoading: createRef(false),
    },
    status: {
      isPlaying: createRef(false),
      isLoading: createRef(false),
      position: createRef(0),
      duration: createRef(180000),
      repeatMode: createRef("off"),
      shuffleMode: createRef("off"),
      heartMode: createRef(false),
      fmMode: createRef(false),
      showLyric: createRef(true),
      mobileFullPlayerPage: createRef<"info" | "lyric">("info"),
      fullQueueOpen: createRef(false),
      commentsOpen: createRef(false),
      volume: createRef(0.7),
      lyricOffsetMs: createRef(0),
      state: createRef("paused"),
      speed: createRef(1),
      trackLoading: createRef(false),
      showComments: vi.fn(),
    },
  };
});

vi.mock("@/services/bridge", () => ({
  isAndroid: true,
  isAndroidNative: true,
  isAndroidPreview: false,
  resolveCoverUrl: (url: string | undefined) => url ?? "",
}));

vi.mock("@/stores/media", () => ({
  useMediaStore: () => reactive(mocks.media),
}));

vi.mock("@/stores/status", () => ({
  useStatusStore: () => reactive(mocks.status),
}));

vi.mock("@/stores/settings", () => ({
  useSettingsStore: () =>
    reactive({
      reducedMotion: true,
      appearance: { wavyProgressBar: false, showQualitySwitch: true },
      player: {
        layout: "classic",
        enableSpectrum: false,
        togetherAvatarsInFullPlayer: false,
      },
      lyric: {
        engine: "physics",
        landscapeCoverOffsetX: 40,
        landscapeLyricPaddingX: 0,
        fontSize: 32,
        fontSizeLandscape: 25,
        fontWeight: 700,
        fontFamily: "",
        alignPosition: 0.35,
        wordFadeWidth: 0.5,
        inactiveAlpha: 0.2,
        hidePassedLines: false,
        enableBlur: false,
        showTranslation: true,
        showRomanization: true,
        amllShowLineRomanization: true,
        amllShowWordRomanization: true,
        enableWordHighlight: true,
        enableFloatAnimation: true,
        enableEmphasizeEffect: true,
        adaptiveFontSize: false,
        enableHdr: false,
        springMass: 0.9,
        springDamping: 15,
        springStiffness: 90,
      },
      system: { androidLyric: { unlockFpsLimit: false } },
    }),
}));

vi.mock("@/composables/useFavorite", () => ({
  useFavorite: () => ({ isLiked: () => false, toggle: vi.fn() }),
}));

vi.mock("@/composables/usePlaylistPicker", () => ({
  usePlaylistPicker: () => ({
    open: ref(false),
    tracks: ref([]),
    mode: ref("add"),
    openPicker: vi.fn(),
  }),
}));

vi.mock("@/composables/useResponsiveLayout", () => ({
  useResponsiveLayout: () => ({
    isAndroidTablet: computed(() => mocks.responsive.isAndroidTablet.value),
    isAndroidPhone: computed(() => mocks.responsive.isAndroidPhone.value),
    isPortrait: computed(() => mocks.responsive.isPortrait.value),
    isPhoneLandscape: computed(() => mocks.responsive.isPhoneLandscape.value),
    height: computed(() => mocks.responsive.height.value),
  }),
}));

vi.mock("@/components/player/usePlaybackQuality", () => ({
  usePlaybackQuality: () => ({ currentLevel: ref("hq") }),
}));

vi.mock("@/composables/usePlaybackTime", () => ({
  usePlaybackTime: () => ({ start: vi.fn(), stop: vi.fn() }),
}));

vi.mock("@/composables/useOrientationTransition", () => ({
  useOrientationTransition: () => ({
    phase: ref("idle"),
    isImmersiveLandscape: ref(false),
    enter: vi.fn(),
    exit: vi.fn(),
    registerLandscapeCover: vi.fn(),
  }),
}));

vi.mock("@/composables/useTogetherDialog", () => ({
  useTogetherEnabled: () => ref(false),
}));

vi.mock("@/composables/useTogetherPresence", () => ({
  useTogetherPresence: () => ({ active: ref(false) }),
}));

vi.mock("@/services/playback", () => ({
  getCurrentTime: () => 0,
}));

vi.mock("@/stores/queue", () => ({
  queueLength: ref(2),
}));

vi.mock("@/core/player", () => ({
  seek: vi.fn(),
  setVolume: vi.fn(),
  togglePlay: vi.fn(),
  prevTrack: vi.fn(),
  nextTrack: vi.fn(),
  cycleRepeatMode: vi.fn(),
  toggleShuffleMode: vi.fn(),
  dislikeFmTrack: vi.fn(),
  exitHeartMode: vi.fn(),
}));

const i18n = createI18n({
  legacy: false,
  locale: "zh-CN",
  messages: {
    "zh-CN": {
      settings: {
        fontConfig: { fields: { lyric: "歌词" } },
        playerLayout: { label: "播放器布局" },
      },
      comments: { name: "评论" },
      playlist: { unknownArtist: "未知歌手" },
    },
  },
});

const LyricHostStub = {
  template: "<div />",
  methods: {
    setCurrentTime: vi.fn(),
    freeze: vi.fn(),
    resume: vi.fn(),
    refreshLayout: vi.fn(),
    suppressTapSeek: vi.fn(),
  },
};

const IconStub = { template: "<span />" };

const mountMobilePlayer = () =>
  shallowMount(FullPlayerMobile, {
    global: {
      plugins: [i18n],
      stubs: {
        Transition: false,
        AndroidMainLyricHost: LyricHostStub,
        AMLLLyrics: LyricHostStub,
        TogetherAudience: true,
        SPopover: true,
        SSlider: true,
        SButton: true,
        SImg: true,
        IconLucideHeartOff: IconStub,
        IconSpHeartMode: IconStub,
        IconLucideShuffle: IconStub,
        IconSpPlayOrder: IconStub,
        IconLucideSkipBack: IconStub,
        IconLucidePause: IconStub,
        IconLucidePlay: IconStub,
        IconLucideSkipForward: IconStub,
        IconLucideInfinity: IconStub,
        IconLucideRepeat1: IconStub,
        IconLucideRepeat: IconStub,
        IconLucideMic: IconStub,
        IconSpLossless: IconStub,
      },
    },
  });

describe("FullPlayerMobile 顶栏歌词按钮防重复", () => {
  beforeEach(() => {
    mocks.responsive.isPortrait.value = true;
    mocks.responsive.isPhoneLandscape.value = false;
    mocks.media.parsedLyric.value = [{ startTime: 0, text: "line" }];
    mocks.media.lyricLoading.value = false;
    mocks.status.showLyric.value = true;
    mocks.status.mobileFullPlayerPage.value = "info";
  });

  it("竖屏隐藏左上角歌词按钮，仅保留底部歌词/封面切换入口", () => {
    const wrapper = mountMobilePlayer();
    expect(wrapper.find(".top-bar-left .menu-icon").exists()).toBe(false);
    expect(wrapper.find(".lyric-page-toggle").exists()).toBe(true);
  });

  it("横屏且有歌词时显示左上角按钮并切换 showLyric", async () => {
    mocks.responsive.isPortrait.value = false;
    mocks.responsive.isPhoneLandscape.value = true;
    const wrapper = mountMobilePlayer();
    const topBtn = wrapper.find(".top-bar-left .menu-icon");
    expect(topBtn.exists()).toBe(true);
    expect(mocks.status.showLyric.value).toBe(true);

    await topBtn.trigger("click");
    await nextTick();
    expect(mocks.status.showLyric.value).toBe(false);
  });

  it("横屏无歌词时不显示左上角歌词按钮", () => {
    mocks.responsive.isPortrait.value = false;
    mocks.responsive.isPhoneLandscape.value = true;
    mocks.media.parsedLyric.value = [];
    const wrapper = mountMobilePlayer();
    expect(wrapper.find(".top-bar-left .menu-icon").exists()).toBe(false);
  });
});
