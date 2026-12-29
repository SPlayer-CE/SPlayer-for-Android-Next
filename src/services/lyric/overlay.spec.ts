import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMediaStore } from "@/stores/media";
import { loadForTrack } from "./loader";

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
    },
    system: { lyric: { enableOnlineTTMLLyric: true }, localLyric: {} },
  }),
}));
const overlay = vi.fn();
const update = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  vi.stubGlobal("api", {
    nowPlaying: { update },
    lyrics: {
      matchById: async () => ({
        ok: true,
        data: { platform: "netease", format: "lrc", content: "[00:01.00]A\n[00:05.00]B" },
      }),
      fetchTTMLOverlay: overlay,
    },
  });
  useMediaStore().setTrack({
    id: "1",
    source: "netease",
    title: "test",
    artists: [],
    duration: 60000,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["negative", "<tt><body></body></tt>", "timeout"])(
  "10 秒后 TTML 返回 %s 时保留原歌词与当前行",
  async (data) => {
    overlay.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10000));
      if (data === "timeout") throw new Error("timeout");
      return { ok: true, data };
    });
    const loading = loadForTrack(null);
    await vi.advanceTimersByTimeAsync(9000);
    const media = useMediaStore();
    expect(overlay).toHaveBeenCalledOnce();
    expect(media.parsedLyric.length).toBe(2);
    media.updateLyricIndex(9000);
    const lines = media.parsedLyric;
    const index = media.lyricIndex;
    update.mockClear();
    await vi.advanceTimersByTimeAsync(11000);
    await loading;
    expect(media.parsedLyric).toBe(lines);
    expect(media.lyricIndex).toBe(index);
    expect(media.activeLyric?.format).toBe("lrc");
    expect(update).not.toHaveBeenCalled();
  },
);
