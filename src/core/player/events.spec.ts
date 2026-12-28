import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleEvent } from "./events";

const { status, bridgeState, recover, ownsRoom, unavailable } = vi.hoisted(() => ({
  status: { state: "playing", trackLoading: false },
  bridgeState: { isAndroidNative: true },
  recover: vi.fn(),
  ownsRoom: vi.fn(() => false),
  unavailable: vi.fn(),
}));

vi.mock("@/stores/status", () => ({ useStatusStore: () => status }));
vi.mock("@/stores/media", () => ({}));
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
