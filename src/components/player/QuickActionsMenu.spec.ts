import { enableAutoUnmount, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick, ref } from "vue";
import { createI18n } from "vue-i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMediaStore } from "@/stores/media";
import QuickActionsMenu from "./QuickActionsMenu.vue";

enableAutoUnmount(afterEach);

const { togetherActiveRef } = vi.hoisted(() => ({
  togetherActiveRef: { value: false },
}));

vi.mock("@/services/bridge", () => ({
  isAndroid: true,
  isAndroidNative: true,
  default: {
    window: {
      onDynamicIslandVisibilityChange: () => () => {},
      onDesktopLyricVisibilityChange: () => () => {},
      setShowStatusBar: vi.fn(),
    },
    player: {},
    android: {},
    system: {},
  },
}));
vi.mock("@/services/lyric/loader", () => ({ watchLyricPreference: vi.fn() }));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    appearance: { advancedEffects: false },
    lyric: {
      fontSize: 28,
      landscapeFontSize: 24,
      align: "left",
      mobileAlign: "left",
      mobilePadding: 24,
      landscapePadding: 24,
      tabletPadding: 24,
      adaptiveFontSize: true,
      enableBlur: false,
      showTranslation: true,
      showRomanization: false,
      cjkTransform: "none",
    },
    preset: {
      uncensorProfanity: false,
    },
    player: {
      showFft: false,
      coverBlur: false,
    },
    system: {
      lyric: { enableOnlineTTMLLyric: false },
      androidLyric: { engine: "web" },
    },
    setSystem: vi.fn(),
  }),
}));
vi.mock("@/stores/user", () => ({
  useUserStore: () => ({ isLoggedIn: false }),
}));
vi.mock("@/core/player", () => ({
  setVolume: vi.fn(),
  toggleShuffleMode: vi.fn(),
  cycleRepeatMode: vi.fn(),
}));
vi.mock("@/composables/useTogetherDialog", () => ({
  useTogetherDialog: () => ({ show: vi.fn() }),
  useTogetherEnabled: () => ref(false),
  useTogetherActive: () => ref(togetherActiveRef.value),
}));
vi.mock("@/stores/together", () => ({
  useTogetherStore: () => ({ members: [] }),
}));
vi.mock("@/components/modals/AbLoopDialog.vue", () => ({
  default: {
    name: "AbLoopDialog",
    props: ["open"],
    emits: ["update:open"],
    template: "<div data-dialog='abLoop' :data-open='String(open)' />",
  },
}));
vi.mock("@/components/modals/EqualizerDialog.vue", () => ({
  default: {
    name: "EqualizerDialog",
    props: ["open"],
    emits: ["update:open"],
    template: "<div data-dialog='equalizer' :data-open='String(open)' />",
  },
}));
vi.mock("@/components/modals/AutoCloseDialog.vue", () => ({
  default: {
    name: "AutoCloseDialog",
    props: ["open"],
    emits: ["update:open"],
    template: "<div data-dialog='autoClose' :data-open='String(open)' />",
  },
}));
vi.mock("@/components/modals/SpeedDialog.vue", () => ({
  default: {
    name: "SpeedDialog",
    props: ["open"],
    emits: ["update:open"],
    template: "<div data-dialog='speed' :data-open='String(open)' />",
  },
}));

const i18n = createI18n({
  legacy: false,
  locale: "zh-CN",
  messages: {
    "zh-CN": {
      abLoop: { title: "AB 循环" },
      equalizer: { title: "均衡器" },
      autoClose: { title: "定时关闭" },
      speed: { title: "播放速度" },
    },
  },
  missingWarn: false,
  fallbackWarn: false,
});

const mountMenu = (props: Record<string, unknown> = {}) =>
  mount(QuickActionsMenu, {
    props,
    global: {
      plugins: [i18n],
      stubs: {
        SPopover: {
          name: "SPopover",
          props: ["open"],
          emits: ["update:open"],
          template: "<div><slot name='trigger' /><slot /></div>",
        },
        SButton: { template: "<button type='button'><slot name='icon' /><slot /></button>" },
        SSwitch: true,
        SSlider: true,
        IconLucideRepeat2: true,
        IconLucideSliders: true,
        IconLucideClock: true,
        IconLucideGauge: true,
        IconLucideMoreHorizontal: true,
        IconLucideAudioWaveform: true,
        IconLucideHighlighter: true,
        IconLucideCloud: true,
        IconLucideVolume2: true,
        IconLucideShuffle: true,
        IconLucideRepeat: true,
        IconLucideALargeSmall: true,
        IconLucideScaling: true,
        IconLucideWaves: true,
        IconLucideImage: true,
        IconLucideEyeOff: true,
        IconLucideDroplet: true,
        IconLucideMinus: true,
        IconLucidePlus: true,
        IconLucideHeadphones: true,
      },
    },
  });

beforeEach(() => {
  setActivePinia(createPinia());
  togetherActiveRef.value = false;
  useMediaStore().setTrack({
    id: "1",
    title: "Song",
    source: "netease",
    artists: [],
    duration: 180000,
  });
});

describe("QuickActionsMenu 经典竖屏播放工具入口", () => {
  it("默认、横屏 control 及 AM showPlaybackModes 变体均不渲染 4 工具按钮", () => {
    expect(mountMenu().findAll(".qa-tool")).toHaveLength(0);
    expect(mountMenu({ variant: "control" }).findAll(".qa-tool")).toHaveLength(0);
    expect(
      mountMenu({ variant: "control", showPlaybackModes: true }).findAll(".qa-tool"),
    ).toHaveLength(0);
  });

  it("仅 showPlaybackTools 开启时渲染 4 按钮，打开工具先通知 toolOpen 再关面板并同步关闭", async () => {
    const events: string[] = [];
    const wrapper = mountMenu({
      variant: "mobile",
      showPlaybackTools: true,
      "onUpdate:open": (v: boolean) => events.push(`open:${v}`),
      "onUpdate:toolOpen": (v: boolean) => events.push(`toolOpen:${v}`),
    });

    const buttons = wrapper.findAll(".qa-tool");
    expect(buttons.map((b) => b.text())).toEqual(["AB 循环", "均衡器", "定时关闭", "播放速度"]);

    await buttons[1].trigger("click");
    await nextTick();
    expect(events).toEqual(["toolOpen:true", "open:false"]);
    expect(wrapper.find("[data-dialog='equalizer']").attributes("data-open")).toBe("true");

    wrapper.getComponent({ name: "EqualizerDialog" }).vm.$emit("update:open", false);
    await nextTick();
    expect(events).toEqual(["toolOpen:true", "open:false", "toolOpen:false"]);
  });

  it("组件卸载时若工具弹窗仍处于打开态则补发 toolOpen:false", async () => {
    const onToolOpen = vi.fn();
    const wrapper = mountMenu({
      variant: "mobile",
      showPlaybackTools: true,
      "onUpdate:toolOpen": onToolOpen,
    });
    await wrapper.findAll(".qa-tool")[1].trigger("click");
    expect(onToolOpen).toHaveBeenLastCalledWith(true);
    wrapper.unmount();
    expect(onToolOpen).toHaveBeenLastCalledWith(false);
  });

  it("无当前曲目时禁用 AB 循环；一起听模式禁用 AB 循环与播放速度", async () => {
    useMediaStore().clear();
    const noTrack = mountMenu({ variant: "mobile", showPlaybackTools: true });
    const btns1 = noTrack.findAll(".qa-tool");
    expect(btns1[0].attributes("disabled")).toBeDefined();
    expect(btns1[1].attributes("disabled")).toBeUndefined();
    expect(btns1[2].attributes("disabled")).toBeUndefined();
    expect(btns1[3].attributes("disabled")).toBeUndefined();

    useMediaStore().setTrack({
      id: "1",
      title: "Song",
      source: "netease",
      artists: [],
      duration: 180000,
    });
    togetherActiveRef.value = true;
    const together = mountMenu({ variant: "mobile", showPlaybackTools: true });
    const btns2 = together.findAll(".qa-tool");
    expect(btns2[0].attributes("disabled")).toBeDefined();
    expect(btns2[1].attributes("disabled")).toBeUndefined();
    expect(btns2[2].attributes("disabled")).toBeUndefined();
    expect(btns2[3].attributes("disabled")).toBeDefined();

    await btns2[0].trigger("click");
    await btns2[3].trigger("click");
    expect(together.find("[data-dialog]").exists()).toBe(false);
  });
});
