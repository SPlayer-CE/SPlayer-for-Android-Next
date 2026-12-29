import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMediaStore } from "@/stores/media";
import { loadForTrack } from "./loader";

const mocks = vi.hoisted(() => ({
  requestTTMLOverlay: vi.fn(),
}));

vi.mock("@/services/bridge", () => ({ isAndroid: false, isLanWebClient: () => false }));
vi.mock("@/core/resource/CacheManager", () => ({ useCacheManager: () => ({}) }));
vi.mock("./preload", () => ({ consumePreloadedLyric: async () => ({ hit: false }) }));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: () => ({ list: [] }) }));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    preset: {},
    lyric: {
      lyricSourcePreference: "auto",
      lyricSourceOrder: ["netease"],
      lyricFormatOrder: ["ttml", "lrc"],
      smartPreferOnline: true,
    },
    system: { lyric: { enableOnlineTTMLLyric: true }, localLyric: {} },
  }),
}));
vi.mock("./request", () => ({
  requestStreamingLyric: vi.fn(async () => null),
  requestPlatformLyric: vi.fn(async () => ({
    platform: "netease",
    format: "lrc",
    content: "[00:01.00]有效LRC第一行\n[00:05.00]第二行",
  })),
  requestTTMLOverlay: mocks.requestTTMLOverlay,
}));

describe("流媒体 TTML 覆盖歌词校验", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.stubGlobal("api", { nowPlaying: { update: vi.fn() } });
    useMediaStore().setTrack({
      id: "streaming-1",
      source: "streaming",
      title: "流媒体歌曲",
      artists: [],
      duration: 60000,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("空 <tt> 壳 TTML 不覆盖已获取的有效在线 LRC", async () => {
    mocks.requestTTMLOverlay.mockResolvedValue({ ok: true, data: "<tt><body></body></tt>" });

    await loadForTrack(null);

    const media = useMediaStore();
    expect(media.parsedLyric.length).toBe(2);
    expect(media.activeLyric?.format).toBe("lrc");
  });

  it("含 <p> 的有效 TTML 正常覆盖 LRC", async () => {
    mocks.requestTTMLOverlay.mockResolvedValue({
      ok: true,
      data: '<tt><body><p begin="00:01.00" end="00:05.00">T1</p><p begin="00:05.00" end="00:09.00">T2</p></body></tt>',
    });

    await loadForTrack(null);

    const media = useMediaStore();
    expect(media.activeLyric?.format).toBe("ttml");
    expect(media.parsedLyric.length).toBe(2);
  });
});
