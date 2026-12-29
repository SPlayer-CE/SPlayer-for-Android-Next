import type { AudioQuality } from "@shared/types/player";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import { createI18n } from "vue-i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SPopselect from "@/components/ui/SPopselect.vue";
import QualityControl from "./QualityControl.vue";

enableAutoUnmount(afterEach);
vi.mock("@/composables/useAndroidBack", () => ({ useBackClosable: vi.fn() }));

const { settings, media, platform, reload } = vi.hoisted(() => ({
  settings: { player: { songLevel: "hi-res" } },
  platform: { isAndroidNative: false },
  media: {
    track: { id: 1, source: "netease", quality: { codec: "mp3", bitRate: 320000 } },
    detail: { quality: { codec: "flac", sampleRate: 44100, bitsPerSample: 24 } },
    decodedQuality: undefined as AudioQuality | undefined,
  },
  reload: vi.fn(),
}));
vi.mock("@/utils/platform", () => platform);
vi.mock("@/stores/settings", () => ({ useSettingsStore: () => settings }));
vi.mock("@/stores/media", () => ({ useMediaStore: () => reactive(media) }));
vi.mock("@/core/player", () => ({ reloadCurrentTrack: reload }));

beforeEach(() => {
  settings.player.songLevel = "hi-res";
  platform.isAndroidNative = false;
  media.track.id = 1;
  media.track.source = "netease";
  media.decodedQuality = undefined;
  reload.mockClear();
});

const mountControl = (onOpen = vi.fn()) => {
  const wrapper = mount(QualityControl, {
    props: { "onUpdate:open": onOpen },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: "zh-CN",
          messages: { "zh-CN": { settings: { songLevel: { preferred: "偏好 {level}" } } } },
          missingWarn: false,
          fallbackWarn: false,
        }),
      ],
      components: { SPopselect },
      stubs: {
        SelectRoot: {
          name: "SelectRoot",
          props: ["modelValue", "open"],
          emits: ["update:open", "update:modelValue"],
          template: "<div><slot /></div>",
        },
        SelectTrigger: { template: "<span data-pill><slot /></span>" },
        SelectPortal: { template: "<div><slot /></div>" },
        SelectContent: { template: "<header><slot /></header>" },
        SelectViewport: true,
        SelectItem: true,
        SelectItemText: true,
        SelectItemIndicator: true,
        IconLucideCheck: true,
        STooltip: { template: "<div data-readonly><slot /></div>" },
        IconSpLossless: true,
      },
    },
  });
  return {
    menu: wrapper.getComponent({ name: "SPopselect" }),
    pill: wrapper.get("[data-pill]").text(),
    header: wrapper.get("header").text(),
    wrapper,
  };
};

it("平台降档时按实际格式勾选，仅在主动切换时修改偏好", () => {
  const { menu, pill, header } = mountControl();
  expect(menu.props("modelValue")).toBe("lossless");
  expect(pill).toBe("Lossless");
  expect(header).toContain("偏好 Hi-Res");
  expect(settings.player.songLevel).toBe("hi-res");
  menu.vm.$emit("update:modelValue", "sq");
  expect(settings.player.songLevel).toBe("sq");
  expect(reload).toHaveBeenCalledTimes(1);
});

describe.each(["qqmusic", "kugou"])("Android %s 实播音质", (source) => {
  beforeEach(() => {
    platform.isAndroidNative = true;
    media.track.source = source;
  });

  it.each([
    ["lq", "LQ", "mp3", 128000, 44100, 0],
    ["sq", "SQ", "aac", 192000, 44100, 0],
    ["hq", "HQ", "mp3", 320000, 44100, 0],
    ["lossless", "Lossless", "flac", 0, 44100, 16],
    ["hi-res", "Hi-Res", "flac", 0, 96000, 24],
  ] as const)("胶囊和勾选均为 %s", (level, label, codec, bitRate, sampleRate, bitsPerSample) => {
    media.decodedQuality = { codec, bitRate, sampleRate, bitsPerSample, channels: 2 };
    const { menu, pill, header } = mountControl();
    expect(pill).toBe(label);
    expect(menu.props("modelValue")).toBe(level);
    expect(header.includes("偏好 Hi-Res")).toBe(level !== "hi-res");
    expect(settings.player.songLevel).toBe("hi-res");
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([undefined, "unknown", "mp3", "aac"])("格式 %s 无法判级时不采用历史值", (codec) => {
    if (codec) {
      media.decodedQuality = {
        codec,
        bitRate: 0,
        sampleRate: 44100,
        bitsPerSample: 0,
        channels: 2,
      };
    }
    const { menu, pill, header } = mountControl();
    expect(pill).toBe("—");
    expect(menu.props("modelValue")).toBeUndefined();
    expect(header).not.toContain("偏好");
  });
});

describe("QualityControl 切换与关闭语义", () => {
  it("曲目信息刷新保留菜单，切到另一首在线歌曲时销毁旧菜单并通知底栏", async () => {
    const { wrapper } = mountControl();
    const menu = wrapper.getComponent({ name: "SelectRoot" });
    const store = reactive(media);
    menu.vm.$emit("update:open", true);
    store.track = { ...store.track };
    await nextTick();
    expect(wrapper.getComponent({ name: "SelectRoot" }).props("open")).toBe(true);
    expect(wrapper.emitted("update:open")).toEqual([[true]]);
    store.track = { ...store.track, id: 2 };
    await nextTick();
    expect(wrapper.getComponent({ name: "SelectRoot" }).props("open")).toBe(false);
    expect(wrapper.emitted("update:open")).toEqual([[true], [false]]);
    wrapper.unmount();
  });

  it("点击当前实播档位且不处于降档时不重载", () => {
    media.decodedQuality = {
      codec: "flac",
      sampleRate: 44100,
      bitsPerSample: 16,
      bitRate: 0,
      channels: 2,
    };
    settings.player.songLevel = "lossless";
    const { menu } = mountControl();
    menu.vm.$emit("update:modelValue", "lossless");
    expect(settings.player.songLevel).toBe("lossless");
    expect(reload).not.toHaveBeenCalled();
  });

  it("实际降档后仍可重试设置里的偏好档位", () => {
    const { wrapper } = mountControl();
    wrapper.getComponent({ name: "SelectRoot" }).vm.$emit("update:modelValue", "hi-res");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("降档态点击当前实播档位仅同步偏好而不中断播放", () => {
    settings.player.songLevel = "hi-res";
    media.detail.quality = { codec: "flac", sampleRate: 44100, bitsPerSample: 16 };
    const { menu } = mountControl();
    menu.vm.$emit("update:modelValue", "lossless");
    expect(settings.player.songLevel).toBe("lossless");
    expect(reload).not.toHaveBeenCalled();
  });

  it("弹层打开时切到只读分支或卸载会补发 update:open(false)", async () => {
    const { wrapper } = mountControl();
    wrapper.getComponent({ name: "SelectRoot" }).vm.$emit("update:open", true);
    expect(wrapper.emitted("update:open")).toEqual([[true]]);

    // 切到只读分支使 interactive && canSwitchQuality 变为 false
    await wrapper.setProps({ interactive: false });
    expect(wrapper.findComponent(SPopselect).exists()).toBe(false);
    expect(wrapper.get("[data-readonly]").text()).toBe("Lossless");
    expect(wrapper.emitted("update:open")).toEqual([[true], [false]]);
    wrapper.unmount();

    const onOpen = vi.fn();
    const second = mountControl(onOpen);
    second.wrapper.getComponent({ name: "SelectRoot" }).vm.$emit("update:open", true);
    second.wrapper.unmount();
    expect(onOpen.mock.calls).toEqual([[true], [false]]);
  });
});
