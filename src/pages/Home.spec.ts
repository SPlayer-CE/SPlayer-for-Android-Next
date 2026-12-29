import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { describe, expect, it, vi } from "vitest";
import Home from "./Home.vue";

const { layoutState } = vi.hoisted(() => ({
  layoutState: { useMobileLayout: true, isAndroid: true, mobileUiStyle: "classic" as string },
}));

vi.mock("@/components/home/RepeatDeck.vue", () => ({
  default: { template: "<div />" },
}));
vi.mock("@/components/home/PlaylistVinylShelf.vue", () => ({
  default: { template: "<div />" },
}));
vi.mock("@/components/home/ArtistRing.vue", () => ({
  default: { template: "<div />" },
}));
vi.mock("@/components/home/AlbumStack.vue", () => ({
  default: { template: "<div />" },
}));

vi.mock("@/services/bridge", () => ({
  get isAndroid() {
    return layoutState.isAndroid;
  },
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    appearance: {
      get mobileUiStyle() {
        return layoutState.mobileUiStyle;
      },
    },
  }),
}));
vi.mock("@/composables/useResponsiveLayout", () => ({
  useResponsiveLayout: () => ({
    get useMobileLayout() {
      return layoutState.useMobileLayout;
    },
  }),
}));
vi.mock("@/composables/useFloatingPlayerBar", () => ({
  useFloatingPlayerBar: () => ({ isFloatingBar: false }),
}));
vi.mock("@/composables/home/useHomeHeader", () => ({
  useHomeHeader: () => ({
    greetingTitle: "晚上好",
    greetingSub: "",
    headerStats: [],
    load: vi.fn(),
  }),
}));
vi.mock("@/composables/home/useDailyRecommend", () => ({
  useDailyRecommend: () => ({
    hero: {
      kind: "daily",
      tag: "每日推荐",
      title: "从「这是一首名字特别特别长需要被省略号截断而不能超出卡片边界的歌曲标题」听起",
      subtitle: "根据你的口味精选 · 30 首",
      cover: "",
    },
    loading: false,
    previewTracks: [],
    playAll: vi.fn(),
    addToQueue: vi.fn(),
    load: vi.fn(),
  }),
}));
vi.mock("@/composables/home/useQuickActions", () => ({
  useQuickActions: () => ({ quickActions: [] }),
}));
vi.mock("@/composables/home/useContinueListening", () => ({
  useContinueListening: () => ({
    items: [],
    title: "继续聆听",
    subtitle: "",
    load: vi.fn(),
  }),
}));
vi.mock("@/composables/home/useHomeDiscover", () => ({
  useHomeDiscover: () => ({
    recommendPlaylists: [],
    recommendTitle: "",
    recommendSubtitle: "",
    radarPlaylists: [],
    artists: [],
    newAlbums: [],
    load: vi.fn(),
  }),
}));
vi.mock("@/utils/navigate", () => ({
  navigateToPlaylist: vi.fn(),
  navigateToArtist: vi.fn(),
  navigateToAlbum: vi.fn(),
}));
vi.mock("@/core/player", () => ({ playNow: vi.fn() }));

const mountHome = () =>
  mount(Home, {
    global: {
      plugins: [createI18n({ legacy: false, missingWarn: false, messages: { "zh-CN": {} } })],
      stubs: {
        SCard: { template: '<div class="s-card"><slot /></div>' },
        STag: { template: "<span><slot /></span>" },
        SButton: { template: "<button><slot /></button>" },
        SImg: { template: "<div />" },
        IconLucidePlay: true,
        IconLucidePlus: true,
        IconLucideHeadphones: true,
        RepeatDeck: true,
        PlaylistVinylShelf: true,
        ArtistRing: true,
        AlbumStack: true,
        CoverList: true,
      },
    },
  });

describe("首页每日推荐卡片标题溢出约束", () => {
  it("移动端经典居中布局下容器类互斥且标题与副标题限制在信息列内省略", () => {
    layoutState.useMobileLayout = true;
    layoutState.isAndroid = true;
    layoutState.mobileUiStyle = "classic";

    const wrapper = mountHome();
    const card = wrapper.get(".home-hero");
    const containerClasses = Array.from(card.element.firstElementChild!.classList);
    const h2 = card.get("h2");
    const subtitle = card.get("p");
    const infoColClasses = Array.from(h2.element.parentElement!.classList);

    expect(card.classes()).toContain("min-w-0");
    expect(containerClasses).toEqual(
      expect.arrayContaining(["flex", "min-w-0", "flex-col", "items-center", "gap-3", "p-3"]),
    );
    expect(containerClasses).not.toContain("items-stretch");
    expect(containerClasses).not.toContain("gap-4");
    expect(containerClasses).not.toContain("p-4");

    expect(infoColClasses).toEqual(
      expect.arrayContaining([
        "w-full",
        "max-w-full",
        "min-w-0",
        "flex-1",
        "items-center",
        "text-center",
      ]),
    );
    expect(h2.classes()).toEqual(expect.arrayContaining(["w-full", "max-w-full", "truncate"]));
    expect(subtitle.classes()).toEqual(
      expect.arrayContaining(["w-full", "max-w-full", "truncate"]),
    );
  });

  it("移动端现代布局（modernHome = true）下横排容器类互斥、左对齐且标题与副标题均受约束", () => {
    layoutState.useMobileLayout = true;
    layoutState.isAndroid = true;
    layoutState.mobileUiStyle = "modern";

    const wrapper = mountHome();
    const card = wrapper.get(".home-hero");
    const containerClasses = Array.from(card.element.firstElementChild!.classList);
    const h2 = card.get("h2");
    const subtitle = card.get("p");
    const infoColClasses = Array.from(h2.element.parentElement!.classList);

    expect(card.classes()).toContain("min-w-0");
    expect(card.classes()).not.toContain("min-h-40");
    expect(containerClasses).toEqual(
      expect.arrayContaining(["flex", "min-w-0", "flex-row", "items-center", "gap-3", "p-3"]),
    );
    expect(containerClasses).not.toContain("flex-col");
    expect(containerClasses).not.toContain("items-stretch");
    expect(containerClasses).not.toContain("gap-4");
    expect(containerClasses).not.toContain("p-4");

    expect(infoColClasses).toEqual(
      expect.arrayContaining([
        "w-full",
        "max-w-full",
        "min-w-0",
        "flex-1",
        "items-start",
        "text-left",
      ]),
    );
    expect(infoColClasses).not.toContain("items-center");
    expect(h2.classes()).toEqual(expect.arrayContaining(["w-full", "max-w-full", "truncate"]));
    expect(subtitle.classes()).toEqual(
      expect.arrayContaining(["w-full", "max-w-full", "truncate"]),
    );
  });

  it("桌面横排布局下使用桌面专属容器类且标题与副标题均带完整截断约束", () => {
    layoutState.useMobileLayout = false;
    layoutState.isAndroid = false;
    layoutState.mobileUiStyle = "classic";

    const wrapper = mountHome();
    const card = wrapper.get(".home-hero");
    const containerClasses = Array.from(card.element.firstElementChild!.classList);
    const h2 = card.get("h2");
    const subtitle = card.get("p");
    const infoColClasses = Array.from(h2.element.parentElement!.classList);

    expect(containerClasses).toEqual(
      expect.arrayContaining(["flex", "min-w-0", "items-stretch", "gap-4", "p-4"]),
    );
    expect(containerClasses).not.toContain("items-center");
    expect(containerClasses).not.toContain("gap-3");
    expect(containerClasses).not.toContain("p-3");

    expect(infoColClasses).toEqual(
      expect.arrayContaining(["w-full", "max-w-full", "min-w-0", "flex-1"]),
    );
    expect(infoColClasses).not.toContain("items-center");
    expect(h2.classes()).toEqual(expect.arrayContaining(["w-full", "max-w-full", "truncate"]));
    expect(subtitle.classes()).toEqual(
      expect.arrayContaining(["w-full", "max-w-full", "truncate"]),
    );
  });
});
