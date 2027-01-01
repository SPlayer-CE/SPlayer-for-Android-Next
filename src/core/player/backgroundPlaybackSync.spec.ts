import { reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mediaSessionManager } from "./MediaSessionManager";

const { settings, bridgeMocks } = vi.hoisted(() => ({
  settings: {
    androidMediaControllerEnabled: true,
    androidMediaControllerDesktopLyricEnabled: false,
    androidCarBluetoothLyricsEnabled: false,
    androidAllowMixWithOthers: false,
    player: {
      songLevel: "hq",
      allowTrialPlay: false,
      pauseOnDeviceSwitch: true,
    },
    system: { cache: { songCache: { enabled: true } } },
  },
  bridgeMocks: {
    setAllowMixWithOthers: vi.fn().mockResolvedValue(undefined),
    updateMetadata: vi.fn().mockResolvedValue(undefined),
    updateNotificationPrefs: vi.fn().mockResolvedValue(undefined),
    syncApiContext: vi.fn().mockResolvedValue(undefined),
    onCustomAction: vi.fn(() => () => {}),
    setPauseOnDeviceSwitch: vi.fn().mockResolvedValue({ success: true }),
  },
}));

const reactiveSettings = reactive(settings);
const media = {
  track: { source: "netease", id: "42" } as { source: string; id: string } | null,
  playbackGeneration: undefined as number | undefined,
};
const user = {
  cookie: "",
  profile: null as { userId: number } | null,
  likedSongIds: new Set<string>(),
  likedSongIdsReady: true,
};

vi.mock("@/stores/settings", () => ({ useSettingsStore: () => reactiveSettings }));
vi.mock("@/stores/media", () => ({ useMediaStore: () => media }));
vi.mock("@/stores/user", () => ({ useUserStore: () => user }));
vi.mock("@/stores/queue", () => ({ queue: { value: [] }, queueGeneration: { value: 0 } }));
vi.mock("@/stores/status", () => ({ useStatusStore: () => ({ currentSource: null }) }));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: () => ({ list: [] }) }));
vi.mock("@/services/bridge", () => ({
  isAndroidNative: true,
  isAndroid: true,
  default: {
    player: { setPauseOnDeviceSwitch: bridgeMocks.setPauseOnDeviceSwitch },
    android: {
      onCustomAction: bridgeMocks.onCustomAction,
      updateNotificationPrefs: bridgeMocks.updateNotificationPrefs,
      syncApiContext: bridgeMocks.syncApiContext,
      updateMetadata: bridgeMocks.updateMetadata,
      setAllowMixWithOthers: bridgeMocks.setAllowMixWithOthers,
    },
  },
}));
vi.mock("@/services/lyric/loader", () => ({ beginLoad: vi.fn(), loadForTrack: vi.fn() }));
vi.mock("@/composables/useLanSyncRole", () => ({ isLanSyncReceiver: () => false }));
vi.mock("@/composables/lanSyncRemote", () => ({ isApplyingRemoteState: () => false }));
vi.mock("@/services/togetherSession", () => ({ ownsTogetherPlayback: () => false }));
vi.mock("./fm", () => ({}));

afterEach(() => {
  mediaSessionManager.dispose();
});

describe("updateMetadata 播放代次保护", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    media.track = { source: "netease", id: "42" };
    media.playbackGeneration = undefined;
    user.likedSongIds = new Set();
    vi.spyOn(mediaSessionManager, "syncAndroidApiContext").mockResolvedValue();
  });

  it("playbackGeneration 存在时随元数据一并推送", async () => {
    media.playbackGeneration = 7;
    await mediaSessionManager.updateMetadata();
    expect(bridgeMocks.updateMetadata).toHaveBeenCalledWith({
      track: media.track,
      liked: false,
      playbackGeneration: 7,
    });
  });

  it("playbackGeneration 不存在或非法时保持 { track, liked } 载荷", async () => {
    for (const invalid of [undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      bridgeMocks.updateMetadata.mockClear();
      media.playbackGeneration = invalid;
      await mediaSessionManager.updateMetadata();
      expect(bridgeMocks.updateMetadata).toHaveBeenCalledWith({ track: media.track, liked: false });
      expect(bridgeMocks.updateMetadata.mock.calls[0][0]).not.toHaveProperty("playbackGeneration");
    }
  });

  it("syncAndroidApiContext 期间 playbackGeneration 变化时丢弃过期推送", async () => {
    media.playbackGeneration = 5;
    let resolveSync!: () => void;
    vi.mocked(mediaSessionManager.syncAndroidApiContext).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSync = resolve;
        }),
    );

    const pending = mediaSessionManager.updateMetadata();
    expect(bridgeMocks.updateMetadata).not.toHaveBeenCalled();
    media.playbackGeneration = 6;
    resolveSync();
    await pending;
    expect(bridgeMocks.updateMetadata).not.toHaveBeenCalled();
  });

  it("syncAndroidApiContext 期间代次从 undefined 变为有效值时同样丢弃过期推送", async () => {
    media.playbackGeneration = undefined;
    let resolveSync!: () => void;
    vi.mocked(mediaSessionManager.syncAndroidApiContext).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSync = resolve;
        }),
    );

    const pending = mediaSessionManager.updateMetadata();
    media.playbackGeneration = 7;
    resolveSync();
    await pending;
    expect(bridgeMocks.updateMetadata).not.toHaveBeenCalled();
  });
});
