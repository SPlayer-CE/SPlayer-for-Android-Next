import type { AudioQuality, Track } from "@shared/types/player";
import { computed, shallowRef } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePlaybackQuality } from "./usePlaybackQuality";

const { platform, media } = vi.hoisted(() => ({
  platform: { isAndroidNative: true },
  media: {
    decodedQuality: undefined as AudioQuality | undefined,
    detail: null as { quality: AudioQuality } | null,
  },
}));

vi.mock("@/utils/platform", () => platform);
vi.mock("@/stores/media", () => ({
  useMediaStore: () => media,
}));

const qualityHiRes: AudioQuality = {
  codec: "flac",
  sampleRate: 96000,
  bitsPerSample: 24,
  bitRate: 0,
  channels: 2,
};

const qualityLossless: AudioQuality = {
  codec: "flac",
  sampleRate: 44100,
  bitsPerSample: 16,
  bitRate: 0,
  channels: 2,
};

const qualityHq: AudioQuality = {
  codec: "mp3",
  sampleRate: 44100,
  bitsPerSample: 0,
  bitRate: 320000,
  channels: 2,
};

const qualityLq: AudioQuality = {
  codec: "mp3",
  sampleRate: 44100,
  bitsPerSample: 0,
  bitRate: 128000,
  channels: 2,
};

const makeTrack = (overrides: Partial<Track> = {}): Track => ({
  id: "track-1",
  source: "netease",
  title: "Test Track",
  artists: [{ name: "Artist" }],
  duration: 180000,
  ...overrides,
});

const createPlaybackQuality = (track: Track | null | undefined) => {
  const displayTrack = shallowRef<Track | null | undefined>(track);
  return {
    displayTrack,
    ...usePlaybackQuality(computed(() => displayTrack.value)),
  };
};

beforeEach(() => {
  platform.isAndroidNative = true;
  media.decodedQuality = undefined;
  media.detail = null;
});

describe("Android 在线平台曲目严格使用实播解码音质", () => {
  it.each(["netease", "qqmusic", "kugou"] as const)(
    "%s 曲目有 decodedQuality 时忽略 detail 与 track 的音质",
    (source) => {
      media.decodedQuality = qualityHiRes;
      media.detail = { quality: qualityLossless };
      const track = makeTrack({ source, quality: qualityHq });

      const state = createPlaybackQuality(track);

      expect(state.quality.value).toBe(qualityHiRes);
      expect(state.currentLevel.value).toBe("hi-res");
      expect(state.qualityLabel.value).toBe("Hi-Res");
      expect(state.isLossless.value).toBe(true);
    },
  );

  it.each(["netease", "qqmusic", "kugou"] as const)(
    "%s 曲目无 decodedQuality 时 quality 为 undefined，不回退 detail/track",
    (source) => {
      media.decodedQuality = undefined;
      media.detail = { quality: qualityLossless };
      const track = makeTrack({ source, quality: qualityHq });

      const state = createPlaybackQuality(track);

      expect(state.quality.value).toBeUndefined();
      expect(state.currentLevel.value).toBeUndefined();
      expect(state.qualityLabel.value).toBe("—");
      expect(state.isLossless.value).toBe(false);
    },
  );
});

describe("Android 非严格在线平台曲目回退音质链", () => {
  const fallbackCases: Array<[string, Track]> = [
    ["local", makeTrack({ source: "local", quality: qualityLq })],
    ["cloud: true", makeTrack({ source: "netease", cloud: true, quality: qualityLq })],
    ["streaming", makeTrack({ source: "streaming", quality: qualityLq })],
  ];

  it.each(fallbackCases)("%s 优先使用 media.decodedQuality", (_name, track) => {
    media.decodedQuality = qualityHiRes;
    media.detail = { quality: qualityHq };

    const state = createPlaybackQuality(track);

    expect(state.quality.value).toBe(qualityHiRes);
    expect(state.currentLevel.value).toBe("hi-res");
    expect(state.qualityLabel.value).toBe("Hi-Res");
    expect(state.isLossless.value).toBe(true);
  });

  it.each(fallbackCases)("%s 无 decodedQuality 时回退 media.detail.quality", (_name, track) => {
    media.decodedQuality = undefined;
    media.detail = { quality: qualityHq };

    const state = createPlaybackQuality(track);

    expect(state.quality.value).toBe(qualityHq);
    expect(state.currentLevel.value).toBe("hq");
    expect(state.qualityLabel.value).toBe("HQ");
    expect(state.isLossless.value).toBe(false);
  });

  it.each(fallbackCases)("%s 无 decodedQuality 与 detail 时回退 track.quality", (_name, track) => {
    media.decodedQuality = undefined;
    media.detail = null;

    const state = createPlaybackQuality(track);

    expect(state.quality.value).toStrictEqual(qualityLq);
    expect(state.currentLevel.value).toBe("lq");
    expect(state.qualityLabel.value).toBe("LQ");
    expect(state.isLossless.value).toBe(false);
  });

  it.each(fallbackCases)("%s 三者皆无时 quality 为 undefined", (_name, track) => {
    media.decodedQuality = undefined;
    media.detail = null;
    const noQualityTrack = { ...track, quality: undefined };

    const state = createPlaybackQuality(noQualityTrack);

    expect(state.quality.value).toBeUndefined();
    expect(state.currentLevel.value).toBeUndefined();
    expect(state.qualityLabel.value).toBe("—");
    expect(state.isLossless.value).toBe(false);
  });
});

describe("非 Android 与响应式切换", () => {
  it("非 Android 时在线平台曲目同样回退 detail/track 音质", () => {
    platform.isAndroidNative = false;
    media.decodedQuality = undefined;
    media.detail = { quality: qualityHq };
    const track = makeTrack({ source: "netease", quality: qualityLq });

    const withDetail = createPlaybackQuality(track);
    expect(withDetail.quality.value).toBe(qualityHq);

    media.detail = null;
    const withoutDetail = createPlaybackQuality(track);
    expect(withoutDetail.quality.value).toStrictEqual(qualityLq);
  });

  it("displayTrack 切换时实时重新计算音质", () => {
    media.decodedQuality = undefined;
    media.detail = { quality: qualityHq };
    const { displayTrack, quality, currentLevel } = createPlaybackQuality(
      makeTrack({ source: "netease", quality: qualityLq }),
    );

    expect(quality.value).toBeUndefined();
    expect(currentLevel.value).toBeUndefined();

    displayTrack.value = makeTrack({ source: "local", quality: qualityLq });
    expect(quality.value).toBe(qualityHq);
    expect(currentLevel.value).toBe("hq");
  });
});
