import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => {
  const media = {
    track: null as unknown,
    detail: null as unknown,
    activeLyric: null as { source: string; format: string; platform?: string } | null,
    parsedLyric: [] as unknown[],
    setLyric: vi.fn(),
    resetLyricState: vi.fn(),
  };
  return {
    media,
    settings: {
      lyric: {
        lyricSourcePreference: "self",
        lyricSourceOrder: ["kugou"],
        lyricFormatOrder: ["lrc"],
        smartPreferOnline: false,
        preferPluginLyric: false,
        detectBackgroundLyrics: false,
      },
      system: {
        cache: { enabled: false },
        lyric: { enableOnlineTTMLLyric: false },
        localLyric: {
          enableSidecarMatch: false,
          enableLocalTTMLOverride: false,
          repoDir: "",
        },
      },
    },
    matchById: vi.fn(),
    matchByQuery: vi.fn(),
  };
});

vi.mock("@/stores/media", () => ({ useMediaStore: () => mocks.media }));
vi.mock("@/stores/settings", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/services/bridge", () => ({ isAndroid: false, isLanWebClient: () => false }));
vi.mock("@/core/resource/CacheManager", () => ({
  useCacheManager: () => ({ get: vi.fn(), set: vi.fn() }),
}));
vi.mock("@/services/lyric/preload", () => ({
  consumePreloadedLyric: vi.fn(async () => ({ hit: false })),
}));
vi.mock("@/services/lyric/resolve", () => ({
  embeddedLyricFromDetail: vi.fn(() => null),
  isBetterFormat: vi.fn(() => false),
  isPluginLyricPreferred: vi.fn(() => false),
  resolveLocalRepoLyric: vi.fn(async () => null),
  resolvePluginLyric: vi.fn(async () => null),
  resolveStreamingByPreference: vi.fn(async () => null),
  resolveUserLyric: vi.fn(async () => null),
}));
vi.mock("@/services/lyric/request", () => ({
  isNumericSongId: (id?: string) => /^\d+$/.test(id ?? ""),
  resolveQQMusicLyricLookupId: (track: { id: string }) => track.id,
}));

import { loadForTrack } from "./loader";

const track: Track = {
  id: "kg-hash-001",
  source: "kugou",
  title: "KG Song",
  artists: [{ id: "artist-1", name: "Singer" }],
  duration: 200_000,
};

describe("酷狗本家歌词 byId 回退", () => {
  beforeEach(() => {
    mocks.media.track = track;
    mocks.media.detail = null;
    mocks.media.activeLyric = null;
    mocks.media.parsedLyric = [{ time: 0, text: "lyric" }];
    mocks.media.setLyric.mockImplementation(
      (source: { source: string; format: string; platform?: string }) => {
        mocks.media.activeLyric = source;
      },
    );
    (window as unknown as { api: unknown }).api = {
      lyrics: { matchById: mocks.matchById, matchByQuery: mocks.matchByQuery },
    };
  });

  it("本家 byId 未命中时回退 matchByQuery 并采用返回的歌词", async () => {
    const lrc = "[00:01.00] 回退歌词";
    mocks.matchById.mockResolvedValue({ ok: true, data: null });
    mocks.matchByQuery.mockResolvedValue({
      ok: true,
      data: { platform: "kugou", format: "lrc", content: lrc },
    });

    await loadForTrack(null);

    expect(mocks.matchById).toHaveBeenCalledTimes(1);
    expect(mocks.matchById).toHaveBeenCalledWith("kugou", track.id, track);
    expect(mocks.matchByQuery).toHaveBeenCalledTimes(1);
    expect(mocks.matchByQuery).toHaveBeenCalledWith("kugou", track);
    expect(mocks.media.setLyric).toHaveBeenCalledWith(
      { source: "online", format: "lrc", platform: "kugou" },
      expect.objectContaining({ content: lrc }),
    );
  });

  it("本家 byId 命中时不触发 matchByQuery", async () => {
    const lrc = "[00:02.00] byId 歌词";
    mocks.matchById.mockResolvedValue({
      ok: true,
      data: { platform: "kugou", format: "lrc", content: lrc },
    });

    await loadForTrack(null);

    expect(mocks.matchById).toHaveBeenCalledTimes(1);
    expect(mocks.matchByQuery).not.toHaveBeenCalled();
    expect(mocks.media.setLyric).toHaveBeenCalledWith(
      { source: "online", format: "lrc", platform: "kugou" },
      expect.objectContaining({ content: lrc }),
    );
  });
});
