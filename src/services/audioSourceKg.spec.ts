import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import { ErrorCode } from "@shared/types/errors";

const mocks = vi.hoisted(() => ({
  resolveKugouUrl: vi.fn(),
  resolveNeteaseUrl: vi.fn(),
  resolveQQMusicUrl: vi.fn(),
  handleError: vi.fn(),
  songLookup: vi.fn(),
  songFetch: vi.fn(),
  settings: {
    player: { songLevel: "hq", allowTrialPlay: false },
    system: { cache: { songCache: { enabled: true } } },
  },
}));

vi.mock("@/services/bridge", () => ({
  default: {
    cache: { song: { lookup: mocks.songLookup, fetch: mocks.songFetch } },
    plugins: { resolveUrl: vi.fn() },
  },
  isAndroid: false,
}));
vi.mock("@/apis/song/kugou", () => ({ resolveKugouUrl: mocks.resolveKugouUrl }));
vi.mock("@/apis/song/netease", () => ({ resolveNeteaseUrl: mocks.resolveNeteaseUrl }));
vi.mock("@/apis/song/qqmusic", () => ({ resolveQQMusicUrl: mocks.resolveQQMusicUrl }));
vi.mock("@/stores/settings", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: () => ({ list: [] }) }));
vi.mock("@/stores/user", () => ({
  useUserStore: () => ({ isLoggedIn: false, fetchStatus: vi.fn() }),
}));
vi.mock("@/stores/streaming", () => ({ useStreamingStore: () => ({ getStreamUrl: vi.fn() }) }));
vi.mock("@/utils/quality", () => ({ getNeteasePlaybackQuality: (level: string) => level }));
vi.mock("@/utils/format/netease", () => ({ normalizeNeteaseMediaUrl: (url: string) => url }));
vi.mock("@/utils/errors", () => ({ handleError: mocks.handleError }));

import { resolveTrackSource } from "./audioSource";

const track: Track = {
  id: "0123456789abcdef0123456789abcdef",
  extId: "123456",
  source: "kugou",
  title: "KG Song",
  artists: [{ id: "artist-1", name: "Singer" }],
  duration: 180_000,
};

describe("酷狗音源试听片段处理", () => {
  beforeEach(() => {
    mocks.settings.player.allowTrialPlay = false;
    mocks.songLookup.mockResolvedValue(null);
    mocks.songFetch.mockResolvedValue(undefined);
  });

  it("返回试听片段且未开启试听播放时，拒绝播放试听地址", async () => {
    mocks.resolveKugouUrl.mockResolvedValue({
      available: true,
      url: "https://kg.test/trial.mp3",
      isTrial: true,
      isFallback: false,
    });
    const onError = vi.fn();

    const result = await resolveTrackSource(track, { onError });

    expect(result).toBeNull();
    expect(onError).toHaveBeenCalledWith(ErrorCode.NETEASE_TRIAL_DISABLED);
    expect(mocks.songFetch).not.toHaveBeenCalled();
  });

  it("返回试听片段且开启试听播放时，标记为 trial 且不生成正曲缓存请求", async () => {
    mocks.settings.player.allowTrialPlay = true;
    mocks.resolveKugouUrl.mockResolvedValue({
      available: true,
      url: "https://kg.test/trial.mp3",
      isTrial: true,
      isFallback: false,
    });

    const result = await resolveTrackSource(track);

    expect(result).toMatchObject({
      source: "https://kg.test/trial.mp3",
      fromCache: false,
      provider: "trial",
    });
    expect(result?.cacheRequest).toBeUndefined();
    await result?.cacheRequest?.();
    expect(mocks.songFetch).not.toHaveBeenCalled();
  });

  it("返回非试听正曲时，按 official 返回并保留缓存请求", async () => {
    mocks.resolveKugouUrl.mockResolvedValue({
      available: true,
      url: "https://kg.test/full.mp3",
      isTrial: false,
      isFallback: false,
    });

    const result = await resolveTrackSource(track);

    expect(result?.provider).toBe("official");
    expect(result?.source).toBe("https://kg.test/full.mp3");
    expect(result?.cacheRequest).toBeTypeOf("function");
    await result?.cacheRequest?.();
    expect(mocks.songFetch).toHaveBeenCalledWith(
      `o:kugou:v2:${track.id}:${track.extId ?? ""}:${track.album?.id ?? ""}:hq`,
      "kugou",
      "https://kg.test/full.mp3",
    );
  });

  it("官方解析不可用且未拿到试听地址时，保留官方错误码", async () => {
    mocks.settings.player.allowTrialPlay = true;
    mocks.resolveKugouUrl.mockResolvedValue({
      available: false,
      errorCode: ErrorCode.NETWORK_ERROR,
    });
    const onError = vi.fn();

    const result = await resolveTrackSource(track, { onError });

    expect(result).toBeNull();
    expect(onError).toHaveBeenCalledWith(ErrorCode.NETWORK_ERROR);
  });
});
