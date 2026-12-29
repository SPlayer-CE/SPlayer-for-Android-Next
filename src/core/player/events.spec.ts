import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleEvent } from "./events";

const { status, media, bridgeState, recover, ownsRoom, unavailable } = vi.hoisted(() => {
  const state = {
    track: null as { id: string; source: string } | null,
    decodedQuality: undefined as unknown,
    playbackGeneration: undefined as number | undefined,
    pendingDecodedQuality: null as {
      trackKey: string;
      quality: unknown;
      playbackGeneration?: number;
    } | null,
    setDecodedQuality(quality: unknown, generation?: number) {
      if (quality === undefined) {
        state.decodedQuality = undefined;
        state.pendingDecodedQuality = null;
        return;
      }
      state.decodedQuality = quality;
      if (generation !== undefined) state.playbackGeneration = generation;
      state.pendingDecodedQuality = null;
    },
    setPendingDecodedQuality(
      pending: {
        trackKey: string;
        quality: unknown;
        playbackGeneration?: number;
      } | null,
    ) {
      state.pendingDecodedQuality = pending;
    },
    reset() {
      state.decodedQuality = undefined;
      state.playbackGeneration = undefined;
      state.pendingDecodedQuality = null;
    },
  };
  return {
    status: { state: "playing", trackLoading: false },
    media: state,
    bridgeState: { isAndroidNative: true },
    recover: vi.fn(),
    ownsRoom: vi.fn(() => false),
    unavailable: vi.fn(),
  };
});

vi.mock("@/stores/status", () => ({ useStatusStore: () => status }));
vi.mock("@/stores/media", () => ({ useMediaStore: () => media }));
vi.mock("@/composables/useFavorite", () => ({}));
vi.mock("@/services/bridge", () => ({
  get isAndroidNative() {
    return bridgeState.isAndroidNative;
  },
}));
vi.mock("@/services/autoClose", () => ({}));
vi.mock("@/services/abLoop", () => ({}));
vi.mock("@/services/cacheScheduler", () => ({}));
vi.mock("@/services/playback", () => ({
  setCurrentTime: vi.fn(),
  setDuration: vi.fn(),
  setSpeed: vi.fn(),
  setPlaying: vi.fn(),
}));
vi.mock("@/services/togetherSession", () => ({ ownsTogetherPlayback: ownsRoom }));
vi.mock("@/services/togetherPlayback", () => ({ notifyTogetherAudioUnavailable: unavailable }));
vi.mock("./stats", () => ({}));
vi.mock("./index", () => ({ isSeeking: () => false, recoverFromSourceFailure: recover }));

describe("播放错误事件处理", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bridgeState.isAndroidNative = true;
    status.state = "playing";
    status.trackLoading = false;
  });

  it.each(["playing", "loading", "idle"])(
    "Android 原生端在 %s 收到终局错误只复位 UI，不重复触发前端恢复",
    async (state) => {
      status.state = state;
      status.trackLoading = true;
      await handleEvent({ type: "error", error: "resolve failed" });
      expect(status.trackLoading).toBe(false);
      expect(status.state).toBe("idle");
      expect(recover).not.toHaveBeenCalled();
    },
  );

  it("Android 一起听房主收到错误仍通知房间", async () => {
    ownsRoom.mockReturnValueOnce(true);
    await handleEvent({ type: "error", error: "403" });
    expect(unavailable).toHaveBeenCalledOnce();
    expect(recover).not.toHaveBeenCalled();
  });

  it.each(["playing", "loading"])(
    "非 Android 端在 %s 收到错误继续触发源失效恢复",
    async (state) => {
      bridgeState.isAndroidNative = false;
      status.state = state;
      await handleEvent({ type: "error", error: "network" });
      expect(recover).toHaveBeenCalledOnce();
      expect(status.state).toBe("idle");
    },
  );

  it.each(["paused", "idle"])("非 Android 端在 %s 收到错误不触发源失效恢复", async (state) => {
    bridgeState.isAndroidNative = false;
    status.state = state;
    await handleEvent({ type: "error", error: "network" });
    expect(recover).not.toHaveBeenCalled();
  });
});

describe("Android 解码音质同步事件", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    media.reset();
    media.track = { id: "3394536752", source: "netease" };
  });

  it("曲目键匹配时写入真实解码音质", async () => {
    const quality = {
      codec: "flac",
      sampleRate: 96000,
      bitsPerSample: 24,
      bitRate: 2800000,
      channels: 2,
    };
    await handleEvent({
      type: "audioFormatChanged",
      data: { quality, trackKey: "netease:3394536752", playbackGeneration: 2 },
    });
    expect(media.decodedQuality).toEqual(quality);
    expect(media.playbackGeneration).toBe(2);
  });

  it("曲目键不匹配时暂存高代次解码音质并忽略低代次滞后事件", async () => {
    const staleQuality = {
      codec: "mp3",
      sampleRate: 44100,
      bitsPerSample: 0,
      bitRate: 128000,
      channels: 2,
    };
    await handleEvent({
      type: "audioFormatChanged",
      data: { quality: staleQuality, trackKey: "qqmusic:001122", playbackGeneration: 4 },
    });
    expect(media.decodedQuality).toBeUndefined();
    expect(media.pendingDecodedQuality).toMatchObject({
      trackKey: "qqmusic:001122",
      playbackGeneration: 4,
    });

    media.playbackGeneration = 5;
    await handleEvent({
      type: "audioFormatChanged",
      data: { quality: staleQuality, trackKey: "qqmusic:001122", playbackGeneration: 4 },
    });
    // 低代次事件不覆盖当前代次，也不覆盖已暂存的解码音质
    expect(media.decodedQuality).toBeUndefined();
    expect(media.playbackGeneration).toBe(5);
  });
});
