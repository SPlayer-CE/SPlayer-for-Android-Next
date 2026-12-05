import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  requestPlatformLyric: vi.fn(),
  settings: {
    lyric: {
      lyricSourcePreference: "auto",
      lyricSourceOrder: ["netease", "qqmusic", "kugou"],
      lyricFormatOrder: ["ttml", "lys", "qrc", "krc", "yrc", "lrc"],
      smartPreferOnline: false,
    },
  },
}));

vi.mock("./request", () => ({
  requestPlatformLyric: (...args: unknown[]) => mocks.requestPlatformLyric(...args),
  requestStreamingLyric: vi.fn(),
  requestTTMLOverlay: vi.fn(),
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => mocks.settings,
}));

import { resolveOnlineByPreference } from "./resolve";

const createTrack = (id: string): Track => ({
  id,
  source: "netease",
  title: `Song ${id}`,
  artists: [{ id: "a1", name: "Artist" }],
  duration: 180_000,
});

describe("resolveOnlineByPreference 平台优先与智能回退", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.settings.lyric.lyricSourcePreference = "auto";
    mocks.settings.lyric.lyricSourceOrder = ["netease", "qqmusic", "kugou"];
    mocks.settings.lyric.smartPreferOnline = false;
  });

  it("偏好平台命中时：优先返回该偏好平台歌词且不查询其他平台", async () => {
    mocks.settings.lyric.lyricSourcePreference = "kugou";

    mocks.requestPlatformLyric.mockImplementation(async (platform: string) => {
      if (platform === "kugou") {
        return {
          platform: "kugou",
          format: "krc",
          content: "[00:01.000]<0,1000>酷狗KRC",
        };
      }
      return null;
    });

    const result = await resolveOnlineByPreference(createTrack("song_hit"), {
      hasLocal: false,
      localFormat: null,
    });

    expect(result).not.toBeNull();
    expect(result?.source.platform).toBe("kugou");
    expect(result?.source.format).toBe("krc");
    expect(mocks.requestPlatformLyric).toHaveBeenCalledTimes(1);
    expect(mocks.requestPlatformLyric).toHaveBeenCalledWith("kugou", expect.anything());
  });

  it("偏好平台查无此歌时：自动智能回退至其余音源平台成功获取歌词", async () => {
    mocks.settings.lyric.lyricSourcePreference = "kugou";

    // 酷狗完全查无此歌，QQ音乐有
    mocks.requestPlatformLyric.mockImplementation(async (platform: string) => {
      if (platform === "kugou") return null;
      if (platform === "netease") return null;
      if (platform === "qqmusic") {
        return {
          platform: "qqmusic",
          format: "qrc",
          content: "[1000,1000]QQ音乐QRC(1000,1000)",
        };
      }
      return null;
    });

    const result = await resolveOnlineByPreference(createTrack("song_fallback"), {
      hasLocal: false,
      localFormat: null,
    });

    expect(result).not.toBeNull();
    expect(result?.source.platform).toBe("qqmusic");
    expect(result?.source.format).toBe("qrc");
    // 验证确实先查了酷狗，酷狗没有才查了 netease 和 qqmusic
    expect(mocks.requestPlatformLyric).toHaveBeenCalledWith("kugou", expect.anything());
    expect(mocks.requestPlatformLyric).toHaveBeenCalledWith("netease", expect.anything());
    expect(mocks.requestPlatformLyric).toHaveBeenCalledWith("qqmusic", expect.anything());
  });
});
