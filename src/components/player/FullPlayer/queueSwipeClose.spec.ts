import { computed, ref } from "vue";
import { mount, shallowMount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FullPlayer from "./index.vue";
import SharedQueuePanel from "./shared/QueuePanel.vue";

if (!globalThis.cancelIdleCallback) {
  globalThis.cancelIdleCallback = ((id: number) => clearTimeout(id)) as typeof cancelIdleCallback;
}
if (!globalThis.requestIdleCallback) {
  globalThis.requestIdleCallback = ((cb: () => void) =>
    setTimeout(cb, 0)) as unknown as typeof requestIdleCallback;
}

const mocks = await vi.hoisted(async () => {
  const { ref: createRef } = await import("vue");
  return {
    statusState: {
      isPlaying: createRef(false),
      isPlayerExpanded: createRef(true),
      fullQueueOpen: createRef(true),
      showLyric: createRef(true),
      mobileFullPlayerPage: createRef("info"),
    },
    responsiveState: {
      useMobileLayout: true,
      isPhoneLandscape: true,
      isCompactMobilePlayer: false,
    },
  };
});

vi.mock("@/services/bridge", () => ({ isAndroid: true }));
vi.mock("@/stores/status", async (importOriginal) => {
  const { reactive } = await import("vue");
  const storeProxy = reactive(mocks.statusState);
  return {
    ...(await importOriginal<typeof import("@/stores/status")>()),
    useStatusStore: () => storeProxy,
  };
});
vi.mock("@/stores/settings", async (importOriginal) => {
  const { reactive } = await import("vue");
  return {
    ...(await importOriginal<typeof import("@/stores/settings")>()),
    useSettingsStore: () =>
      reactive({
        appearance: { mobileUiStyle: "classic" },
        player: { layout: "classic", enableSpectrum: false },
        lyric: { landscapeLyricPaddingX: 20 },
      }),
  };
});
vi.mock("@/composables/useResponsiveLayout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/composables/useResponsiveLayout")>()),
  useResponsiveLayout: () => ({
    useMobileLayout: computed(() => mocks.responsiveState.useMobileLayout),
    isPhoneLandscape: computed(() => mocks.responsiveState.isPhoneLandscape),
    isCompactMobilePlayer: computed(() => mocks.responsiveState.isCompactMobilePlayer),
  }),
}));
vi.mock("@/composables/useImmersiveMode", () => ({
  useImmersiveMode: () => ({
    immersive: ref(false),
    armIdle: vi.fn(),
    onPlayerMouseEnter: vi.fn(),
    onPlayerMouseLeave: vi.fn(),
    onMainMove: vi.fn(),
    onBarEnter: vi.fn(),
    onBarLeave: vi.fn(),
    tapRestoreEnabled: ref(false),
    tapRestoreShield: ref(false),
    onTapRestore: vi.fn(),
  }),
}));
vi.mock("@/composables/useScreenWakeLock", () => ({ useScreenWakeLock: vi.fn() }));
vi.mock("@/composables/useDragOpenPlayer", () => ({
  useMobileCardTransition: () => ({ onEnter: vi.fn(), onLeave: vi.fn() }),
}));
vi.mock("@/services/playerTransition", async () => {
  const { ref: createRef } = await import("vue");
  return {
    fullPlayerReady: createRef(false),
    playerTransitionActive: createRef(false),
    switchPlayerLayout: (apply: () => void) => apply(),
  };
});

const queueTrack = { id: 1, title: "Song", artists: [{ name: "Artist" }], cover: "" };
vi.mock("@/composables/useQueuePanel", async () => {
  const { ref: createRef } = await import("vue");
  return {
    useQueuePanel: () => ({
      statusStore: { playIndex: 0 },
      queue: [queueTrack],
      queueLength: 1,
      formatArtists: () => "Artist",
      playAt: vi.fn(),
      removeAt: vi.fn(),
      clearConfirmOpen: createRef(false),
      clearAll: vi.fn(),
      scrollToCurrent: vi.fn(),
    }),
  };
});

const fireTouch = (target: Element, type: "touchstart" | "touchend", x: number, y: number) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === "touchstart" ? "touches" : "changedTouches", {
    value: [{ clientX: x, clientY: y }],
  });
  target.dispatchEvent(event);
};

const mountPlayer = () => {
  const appHost = document.createElement("div");
  appHost.id = "app";
  document.body.appendChild(appHost);
  const wrapper = shallowMount(FullPlayer, {
    attachTo: appHost,
    global: {
      stubs: {
        Teleport: false,
        PlayerBackground: true,
        BottomSpectrum: true,
        AmMobilePlayer: true,
        FullPlayerMobile: true,
        ClassicLayout: true,
        FullCoverLayout: true,
        FullLyricLayout: true,
        AppleLayout: true,
      },
    },
  });
  const panel = appHost.querySelector(".player-panel") || document.querySelector(".player-panel");
  expect(panel, "播放器面板应已渲染").not.toBeNull();
  panel!.insertAdjacentHTML(
    "beforeend",
    `<div data-player-queue><div class="queue-row">song</div></div>
     <div class="lyric-zone" data-player-layout="lyric">lyric</div>
     <div class="outside-zone">outside</div>`,
  );
  return wrapper;
};

describe("Android 横屏根容器下滑收起手势保护", () => {
  beforeEach(() => {
    mocks.statusState.isPlayerExpanded.value = true;
    mocks.statusState.fullQueueOpen.value = true;
    mocks.responsiveState.useMobileLayout = true;
    mocks.responsiveState.isPhoneLandscape = true;
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("手机横屏播放列表内手指下滑超过阈值不触发收起，队列外下滑仍可收起", () => {
    const wrapper = mountPlayer();
    const panel = document.querySelector("#app .player-panel")!;
    const queueRow = panel.querySelector(".queue-row")!;
    const outside = panel.querySelector(".outside-zone")!;

    // 在队列列表内手指向下滑 200px（往回翻列表 / 下拉），不应关闭队列或播放器
    fireTouch(queueRow, "touchstart", 600, 100);
    fireTouch(queueRow, "touchend", 600, 300);
    expect(mocks.statusState.fullQueueOpen.value).toBe(true);
    expect(mocks.statusState.isPlayerExpanded.value).toBe(true);

    // 模拟快速滑动中虚拟列表回收了起始触摸的 DOM 行，仍应识别为队列内手势
    fireTouch(queueRow, "touchstart", 600, 100);
    queueRow.remove();
    fireTouch(panel, "touchend", 610, 300);
    expect(mocks.statusState.fullQueueOpen.value).toBe(true);
    expect(mocks.statusState.isPlayerExpanded.value).toBe(true);

    // 对照组：在歌词区域下滑仍不关闭（历史歌词区保护不回退）
    const lyricZone = panel.querySelector(".lyric-zone")!;
    fireTouch(lyricZone, "touchstart", 600, 100);
    fireTouch(lyricZone, "touchend", 600, 300);
    expect(mocks.statusState.isPlayerExpanded.value).toBe(true);

    // 对照组：在非排除的背景区域下滑超过 80px，原有收起播放器能力保持可用
    fireTouch(outside, "touchstart", 200, 100);
    fireTouch(outside, "touchend", 205, 200);
    expect(mocks.statusState.isPlayerExpanded.value).toBe(false);
    expect(mocks.statusState.fullQueueOpen.value).toBe(false);

    wrapper.unmount();
  });

  it("平板横屏（useMobileLayout=false）下队列内下滑同样受保护", () => {
    mocks.responsiveState.useMobileLayout = false;
    const wrapper = mountPlayer();
    const queueRow = document.querySelector("#app .queue-row")!;

    fireTouch(queueRow, "touchstart", 500, 80);
    fireTouch(queueRow, "touchend", 510, 260);
    expect(mocks.statusState.fullQueueOpen.value).toBe(true);
    expect(mocks.statusState.isPlayerExpanded.value).toBe(true);

    wrapper.unmount();
  });
});

describe("shared/QueuePanel 手势豁免标识契约", () => {
  it("根节点带有 data-player-queue，列表行处于其内部", () => {
    const wrapper = mount(SharedQueuePanel, {
      global: {
        plugins: [
          createI18n({
            legacy: false,
            missingWarn: false,
            fallbackWarn: false,
            messages: { en: { playlist: { title: "Queue" }, common: { totalSongs: "{count}" } } },
          }),
        ],
        stubs: {
          SButton: { template: "<button><slot name='icon' /></button>" },
          SImg: true,
          SDialog: true,
          SVirtualList: {
            props: ["items"],
            template:
              '<div class="mock-vlist"><div class="mock-item" v-for="item in items" :key="item.id">{{ item.title }}</div></div>',
          },
          IconLucideLocate: true,
          IconLucideTrash2: true,
          IconLucideX: true,
          IconLucideListMusic: true,
        },
      },
    });

    expect(wrapper.attributes("data-player-queue")).toBeDefined();
    expect(wrapper.find("[data-player-queue] .mock-item").exists()).toBe(true);
    wrapper.unmount();
  });
});
