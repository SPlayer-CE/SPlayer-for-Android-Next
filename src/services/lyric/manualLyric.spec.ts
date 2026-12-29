import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import type { LyricManualMatch } from "@shared/types/lyrics";

const mocks = vi.hoisted(() => ({
  settings: {
    system: {
      lyric: { enableOnlineTTMLLyric: true },
      localLyric: { enableLocalTTMLOverride: false, repoDir: "" },
    },
    lyric: {
      lyricSourcePreference: "auto",
      lyricSourceOrder: ["netease", "qqmusic", "kugou"],
      lyricFormatOrder: ["ttml", "yrc", "qrc", "lrc"],
      smartPreferOnline: false,
    },
  },
  api: {
    matchById: vi.fn(),
    matchLocalTTML: vi.fn(),
    searchCandidates: vi.fn(),
    fetchTTMLById: vi.fn(),
    getManualMatch: vi.fn(),
    rememberMatch: vi.fn(),
  },
}));

vi.mock("@/stores/settings", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: () => ({ list: [] }) }));
vi.mock("./request", () => ({
  requestPlatformLyric: vi.fn(),
  requestStreamingLyric: vi.fn(),
  requestTTMLOverlay: vi.fn(),
}));

import { resolveFallbackCandidate, resolveUserLyric } from "./resolve";
import { parseMainLines } from "./verify";

const track: Track = {
  id: "186016",
  source: "netease",
  title: "晴天",
  artists: [{ id: "a1", name: "周杰伦" }],
  duration: 269_000,
};

const makeLrc = (prefix: string): string =>
  Array.from({ length: 8 }, (_, i) => {
    const sec = String((i + 1) * 5).padStart(2, "0");
    return `[00:${sec}.000]${prefix}第${i + 1}句歌词内容完全不同`;
  }).join("\n");

const matchResult = (content: string) => ({
  ok: true,
  data: { platform: "netease", format: "lrc", content },
});

describe("手动歌词解析与同平台候选补试", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.window = globalThis.window ?? ({} as Window & typeof globalThis);
    (globalThis.window as unknown as { api: unknown }).api = {
      lyrics: mocks.api,
    };
    mocks.settings.system.localLyric = { enableLocalTTMLOverride: false, repoDir: "" };
  });

  it("手动选择优先返回 pinned 歌词，并按候选自身的歌名与时长请求", async () => {
    const manual: LyricManualMatch = {
      platform: "netease",
      id: "999",
      name: "晴天（Live）",
      artist: "周杰伦",
      duration: 250_000,
    };
    mocks.api.getManualMatch.mockResolvedValue(manual);
    mocks.api.matchById.mockResolvedValue(matchResult(makeLrc("手动")));

    const res = await resolveUserLyric(track);
    expect(res?.pinned).toBe(true);
    expect(mocks.api.matchById).toHaveBeenCalledWith(
      "netease",
      "999",
      expect.objectContaining({ title: "晴天（Live）", duration: 250_000 }),
    );
  });

  it("手动选择取词失败且本地库未开启时返回 null 以便走后续自动来源", async () => {
    mocks.api.getManualMatch.mockResolvedValue({
      platform: "netease",
      id: "999",
      name: "晴天",
      artist: "周杰伦",
    });
    mocks.api.matchById.mockResolvedValue({ ok: true, data: null });

    expect(await resolveUserLyric(track)).toBeNull();
  });

  it("无手动选择时不请求 matchById 而回退本地仓库判断", async () => {
    mocks.api.getManualMatch.mockResolvedValue(null);
    expect(await resolveUserLyric(track)).toBeNull();
    expect(mocks.api.matchById).not.toHaveBeenCalled();
  });

  it("补试同平台候选时跳过不匹配版本，命中后写入 rememberMatch", async () => {
    mocks.api.searchCandidates.mockResolvedValue({
      ok: true,
      data: [
        {
          platform: "netease",
          id: "best",
          name: "晴天",
          artist: "周杰伦",
          tags: ["name"],
          best: true,
          autoMatched: false,
        },
        {
          platform: "netease",
          id: "other-artist",
          name: "晴天",
          artist: "别人",
          tags: ["name"],
          best: false,
          autoMatched: false,
        },
        {
          platform: "netease",
          id: "bad",
          name: "晴天(翻唱)",
          artist: "周杰伦",
          tags: ["name", "artist"],
          best: false,
          autoMatched: false,
        },
        {
          platform: "netease",
          id: "good",
          name: "晴天 (原版)",
          artist: "周杰伦",
          tags: ["name", "artist"],
          best: false,
          autoMatched: false,
        },
      ],
    });
    mocks.api.matchById.mockImplementation(async (_p: string, id: string) =>
      id === "bad" ? matchResult(makeLrc("苹果香蕉橘子电脑")) : matchResult(makeLrc("基准")),
    );
    mocks.api.rememberMatch.mockResolvedValue(undefined);

    const baseline = parseMainLines("lrc", makeLrc("基准"));
    const fallback = await resolveFallbackCandidate("netease", track, baseline, () => true);

    expect(fallback?.result.input.content).toContain("基准");
    // other-artist 不含 artist 标签被过滤，bad 歌词不匹配被跳过，最终选中 good
    expect(mocks.api.matchById).toHaveBeenCalledTimes(2);
    expect(mocks.api.rememberMatch).toHaveBeenCalledWith(
      track,
      "netease",
      "good",
      expect.objectContaining({ name: "晴天 (原版)" }),
    );
  });
});
