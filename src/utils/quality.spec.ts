import { describe, expect, it } from "vitest";
import type { Track } from "@shared/types/player";
import { getNeteasePlaybackQuality, getQualityLevel, withNeteasePlaybackQuality } from "./quality";
import type { QualityLevel } from "./quality";

const neteaseTrack: Track = {
  id: "1396939671",
  source: "netease",
  title: "Run Out",
  artists: [{ id: "1", name: "Deep Water" }],
  duration: 244822,
  quality: {
    codec: "flac",
    sampleRate: 96000,
    bitsPerSample: 24,
    bitRate: 1536668,
    channels: 2,
  },
};

describe("在线播放音质展示", () => {
  it.each<QualityLevel>(["lq", "sq", "hq", "lossless", "hi-res"])(
    "NCM 请求档位 %s 映射为对应展示音质",
    (level) => {
      const quality = getNeteasePlaybackQuality(level);
      expect(getQualityLevel(quality)).toBe(level);
    },
  );

  it("按当前请求档位回填 NCM 歌曲展示音质，不沿用歌曲详情里的最高品质", () => {
    const result = withNeteasePlaybackQuality(neteaseTrack, "hq");
    expect(result).not.toBe(neteaseTrack);
    expect(result.quality).toMatchObject({ codec: "mp3", bitRate: 320000 });
    expect(getQualityLevel(result.quality)).toBe("hq");
  });

  it("非 NCM 歌曲保持原音质对象不变", () => {
    const localTrack: Track = { ...neteaseTrack, id: "local-1", source: "local" };
    expect(withNeteasePlaybackQuality(localTrack, "hq")).toBe(localTrack);
  });
});
