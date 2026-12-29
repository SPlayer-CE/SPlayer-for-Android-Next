import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import { resolveTrackSource } from "./audioSource";

const { qm, kg, lookup, fetchSong, player } = vi.hoisted(() => ({
  qm: vi.fn(),
  kg: vi.fn(),
  lookup: vi.fn(),
  fetchSong: vi.fn(async () => undefined),
  player: { songLevel: "hi-res", allowTrialPlay: true },
}));
vi.mock("@/apis/qqmusic", () => ({ qqmusicCall: qm }));
vi.mock("@/apis/kugou", () => ({ kugouCall: kg }));
vi.mock("@/apis/song/netease", () => ({}));
vi.mock("@/stores/user", () => ({}));
vi.mock("@/stores/streaming", () => ({}));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: () => ({ list: [] }) }));
vi.mock("@/utils/errors", () => ({ handleError: vi.fn() }));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({ player, system: { cache: { songCache: { enabled: true } } } }),
}));
vi.mock("@/services/bridge", () => ({
  isAndroid: true,
  default: { cache: { song: { lookup, fetch: fetchSong } } },
}));

const url = "https://test.invalid/audio";
describe.each(["qqmusic", "kugou"] as const)("%s 音质请求和缓存", (source) => {
  const track = {
    source,
    id: "song",
    mediaId: "media",
    extId: "audio",
    album: { id: "album" },
    duration: 30000,
  } as Track;
  beforeEach(() => {
    vi.clearAllMocks();
    player.songLevel = "hi-res";
    player.allowTrialPlay = true;
  });
  it.each(["lq", "sq", "hq", "lossless", "hi-res"])(
    "没有搜索音质信息时仍请求 %s，并分档缓存",
    async (level) => {
      player.songLevel = level;
      qm.mockResolvedValue({ code: 200, data: [{ url, level, isFallback: false }] });
      kg.mockResolvedValue({ code: 200, data: { url, level, isTrial: false, isFallback: false } });
      const result = await resolveTrackSource(track);
      const key =
        source === "qqmusic"
          ? `o:qqmusic:v2:song:media:${level}`
          : `o:kugou:v2:song:audio:album:${level}`;
      expect(lookup).toHaveBeenCalledWith(key);
      expect(source === "qqmusic" ? qm : kg).toHaveBeenCalledWith(
        "song_url",
        expect.objectContaining({ level }),
      );
      await result?.cacheRequest?.();
      expect(fetchSong).toHaveBeenCalledWith(key, source, url);
    },
  );
  it("降档后不写入高档缓存", async () => {
    qm.mockResolvedValue({ code: 200, data: [{ url, level: "hq", isFallback: true }] });
    kg.mockResolvedValue({
      code: 200,
      data: { url, level: "hq", isFallback: true, isTrial: false },
    });
    const result = await resolveTrackSource(track);
    expect(result?.source).toBe(url);
    expect(result?.cacheRequest).toBeUndefined();
  });
});

it("酷狗试听不落盘，禁用试听后不可复用", async () => {
  const track = { source: "kugou", id: "trial" } as Track;
  kg.mockResolvedValue({ code: 200, data: { url, isTrial: true } });
  player.allowTrialPlay = true;
  const trial = await resolveTrackSource(track);
  expect(trial?.provider).toBe("trial");
  expect(trial?.cacheRequest).toBeUndefined();
  player.allowTrialPlay = false;
  expect(await resolveTrackSource(track, { silent: true })).toBeNull();
});

it("酷狗服务端显式返回 isFallback=false 时不因上游编码映射差异误判降档", async () => {
  player.songLevel = "sq";
  kg.mockResolvedValue({
    code: 200,
    data: { url, level: "lq", isFallback: false, isTrial: false },
  });
  const kgResult = await resolveTrackSource({
    source: "kugou",
    id: "song",
    extId: "audio",
    album: { id: "album" },
  } as Track);
  expect(kgResult?.source).toBe(url);
  expect(kgResult?.cacheRequest).toBeDefined();
});
