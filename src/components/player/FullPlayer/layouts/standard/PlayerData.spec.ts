import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { describe, expect, it, vi } from "vitest";
import PlayerData from "./PlayerData.vue";

const { navigate, expand, settings } = vi.hoisted(() => ({
  navigate: vi.fn(() => true),
  expand: vi.fn(),
  settings: { lyric: { lyricSourcePreference: "auto" } },
}));

vi.mock("@/stores/settings", () => ({ useSettingsStore: () => settings }));
vi.mock("@/stores/status", () => ({ useStatusStore: () => ({}) }));
vi.mock("@/stores/media", () => ({
  useMediaStore: () => ({
    track: {
      source: "netease",
      title: "Title",
      artists: [{ id: "1", name: "Artist" }, { name: "Unknown" }],
      album: { id: "2", name: "Album" },
    },
    activeLyric: { format: "ttml" },
  }),
}));
vi.mock("@/utils/navigate", () => ({
  canNavigateToResource: ({ id }: { id?: string }) => Boolean(id),
  navigateToResource: navigate,
}));
vi.mock("@/services/playerTransition", () => ({ setPlayerExpanded: expand }));

describe.each(["cover", "lyric"] as const)("横屏紧凑歌曲信息 %s", (compact) => {
  it("保留歌手和专辑跳转、禁用无目标的歌手并同步歌词来源偏好", async () => {
    settings.lyric.lyricSourcePreference = "auto";
    const wrapper = mount(PlayerData, {
      props: { compact },
      global: {
        plugins: [createI18n({ legacy: false, missingWarn: false, fallbackWarn: false })],
        stubs: {
          SMarquee: { template: "<div><slot /></div>" },
          SPopselect: { name: "SPopselect", template: '<div><slot name="trigger" /></div>' },
          IconSpLossless: true,
          IconLucideMic: true,
          IconLucideDisc3: true,
          IconLucideLink2: true,
        },
      },
    });
    const button = (text: string) => wrapper.findAll("button").find((b) => b.text() === text)!;
    expect(button("Unknown").element.disabled).toBe(true);
    await button("Artist").trigger("click");
    expect(navigate).toHaveBeenCalledWith({
      type: "artist",
      source: "netease",
      id: "1",
      name: "Artist",
    });
    expect(expand).toHaveBeenCalledWith(false);
    navigate.mockReturnValueOnce(false);
    await button("Album").trigger("click");
    expect(navigate).toHaveBeenCalledWith({
      type: "album",
      source: "netease",
      id: "2",
      name: "Album",
    });
    expect(expand).toHaveBeenCalledTimes(1);
    const selector = wrapper.getComponent({ name: "SPopselect" });
    expect(selector.text()).toBe("TTML");
    selector.vm.$emit("update:modelValue", "netease");
    expect(settings.lyric.lyricSourcePreference).toBe("netease");
    wrapper.unmount();
  });
});
