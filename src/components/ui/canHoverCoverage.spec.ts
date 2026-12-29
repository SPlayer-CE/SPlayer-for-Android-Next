import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import SSwitch from "./SSwitch.vue";
import SCheckbox from "./SCheckbox.vue";
import SSelect from "./SSelect.vue";
import PlayerData from "@/components/player/FullPlayer/PlayerData.vue";

vi.mock("@/stores/settings", () => ({
  defaultLyricFontSize: 48,
  useSettingsStore: () => ({
    appearance: { advancedEffects: false },
    lyric: { lyricSourcePreference: "auto" },
    player: { showPlaybackSource: true },
  }),
}));

vi.mock("@/stores/media", () => ({
  useMediaStore: () => ({
    decodedQuality: {
      codec: "flac",
      sampleRate: 44100,
      bitsPerSample: 16,
      bitRate: 900000,
      channels: 2,
    },
    track: {
      title: "Song",
      source: "netease",
      artists: [{ id: "1", name: "Artist A" }],
      album: { id: "2", name: "Album X" },
      quality: { level: "lossless" },
    },
    detail: undefined,
    activeLyric: undefined,
    playbackContext: {
      originType: "playlist",
      originId: "p1",
      originName: "Playlist Y",
      provider: "netease",
    },
  }),
}));

vi.mock("@/stores/status", () => ({
  useStatusStore: () => ({ currentTrack: null, isPlayerExpanded: false }),
}));

vi.mock("@/utils/navigate", () => ({
  canNavigateToResource: () => true,
  navigateToResource: vi.fn(() => true),
}));

vi.mock("vue-i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue-i18n")>()),
  useI18n: () => ({ t: (key: string) => key }),
}));

/** 将 reka 触发器降级为原生 button，保留 disabled 原生属性以校验 not-disabled 门控 */
const nativeButtonStub = {
  props: ["disabled"],
  template: '<button :disabled="disabled === true ? true : undefined"><slot /></button>',
};

const slotStub = (tag = "div") => ({ template: `<${tag}><slot /></${tag}>` });

const commonSelectStubs = {
  SelectRoot: slotStub(),
  SelectTrigger: nativeButtonStub,
  SelectValue: slotStub("span"),
  SelectIcon: slotStub("span"),
  SelectPortal: true,
  SelectContent: slotStub(),
  SelectViewport: slotStub(),
  SelectGroup: slotStub(),
  SelectLabel: slotStub(),
  SelectItem: slotStub(),
  SelectItemText: slotStub(),
  SelectItemIndicator: slotStub(),
  IconLucideChevronDown: true,
  IconLucideCheck: true,
};

const expectNoBareHover = (classes: string[]) => {
  expect(classes.some((cls) => cls.startsWith("hover:"))).toBe(false);
};

describe("can-hover:hover 覆盖遗漏组件", () => {
  it("SSwitch 轨道 hover 使用 not-disabled:can-hover:hover: 且禁用态不携带原生 hover", () => {
    for (const [modelValue, hoverClass] of [
      [false, "not-disabled:can-hover:hover:bg-outline-variant/80"],
      [true, "not-disabled:can-hover:hover:bg-primary/90"],
    ] as const) {
      const wrapper = mount(SSwitch, {
        props: { modelValue, disabled: false },
        global: { stubs: { SwitchRoot: nativeButtonStub, SwitchThumb: slotStub("span") } },
      });
      const classes = wrapper.get("button").classes();
      expect(classes).toContain(hoverClass);
      expectNoBareHover(classes);
    }

    const disabledWrapper = mount(SSwitch, {
      props: { modelValue: true, disabled: true },
      global: { stubs: { SwitchRoot: nativeButtonStub, SwitchThumb: slotStub("span") } },
    });
    const button = disabledWrapper.get("button");
    expect(button.attributes("disabled")).toBeDefined();
    expect(button.classes()).toContain("not-disabled:can-hover:hover:bg-primary/90");
    expectNoBareHover(button.classes());
  });

  it("SCheckbox 未勾选可用态 hover 使用 can-hover:hover:，禁用与勾选态不附带该 hover", () => {
    const opts = {
      global: { stubs: { IconLucideMinus: true, IconLucideCheck: true } },
    };
    const enabled = mount(SCheckbox, { ...opts, props: { checked: false } });
    const enabledClasses = enabled.get(".s-checkbox-box").classes();
    expect(enabledClasses).toContain("can-hover:hover:border-on-surface/55");
    expectNoBareHover(enabledClasses);

    const disabled = mount(SCheckbox, { ...opts, props: { checked: false, disabled: true } });
    const disabledClasses = disabled.get(".s-checkbox-box").classes();
    expect(disabledClasses).not.toContain("can-hover:hover:border-on-surface/55");
    expect(disabledClasses.join(" ")).not.toContain("border-on-surface/55");
    expectNoBareHover(disabledClasses);

    const checked = mount(SCheckbox, { ...opts, props: { checked: true } });
    expectNoBareHover(checked.get(".s-checkbox-box").classes());
  });

  it("SSelect 触发器 hover 使用 not-disabled:can-hover:hover:", () => {
    for (const disabled of [false, true]) {
      const wrapper = mount(SSelect, {
        props: { disabled, options: [{ value: "a", label: "A" }], modelValue: "a" },
        global: { stubs: commonSelectStubs },
      });
      const trigger = wrapper.get(".s-select-trigger");
      expect(trigger.classes()).toContain("not-disabled:can-hover:hover:border-on-surface/50");
      expectNoBareHover(trigger.classes());
    }
  });

  it("PlayerData 链接与标签触发器的模板 hover 工具类全部使用 can-hover:hover:", () => {
    const wrapper = mount(PlayerData, {
      global: {
        stubs: {
          SPopover: { template: '<div><slot name="trigger" /></div>' },
          SPopselect: { template: '<div><slot name="trigger" /></div>' },
          SMarquee: slotStub("div"),
          IconSpLossless: true,
          IconLucideMic: true,
          IconLucideDisc3: true,
          IconLucideLink2: true,
        },
      },
    });

    const spans = wrapper.findAll("span");
    for (const text of ["Artist A", "Album X", "Playlist Y"]) {
      const target = spans.find((s) => s.text() === text && s.element.children.length === 0);
      expect(target, `未找到文本为 ${text} 的节点`).toBeDefined();
      expect(target!.classes()).toContain("can-hover:hover:text-cover");
      expectNoBareHover(target!.classes());
    }

    const borderHoverSpans = spans.filter((s) =>
      s.classes().includes("can-hover:hover:border-cover/60"),
    );
    expect(borderHoverSpans.length).toBe(2);
    expect(borderHoverSpans.map((s) => s.text())).toContain("NO-LRC");

    for (const el of wrapper.findAll("*")) {
      expectNoBareHover(el.classes());
    }
  });
});
