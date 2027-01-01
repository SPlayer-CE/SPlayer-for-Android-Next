import { nextTick, reactive } from "vue";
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
    updateNotificationPrefs: vi.fn().mockResolvedValue(undefined),
    syncApiContext: vi.fn().mockResolvedValue(undefined),
    onCustomAction: vi.fn(() => () => {}),
    setPauseOnDeviceSwitch: vi.fn().mockResolvedValue({ success: true }),
  },
}));

const reactiveSettings = reactive(settings);

vi.mock("@/stores/settings", () => ({ useSettingsStore: () => reactiveSettings }));
vi.mock("@/stores/media", () => ({ useMediaStore: () => ({ track: null }) }));
vi.mock("@/stores/user", () => ({
  useUserStore: () => ({
    cookie: "",
    profile: null,
    likedSongIds: new Set<string>(),
    likedSongIdsReady: true,
  }),
}));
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

describe("androidAllowMixWithOthers 即时同步", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reactiveSettings.androidAllowMixWithOthers = false;
  });

  it("初始化即时同步并响应设置切换，dispose 后停止同步", async () => {
    mediaSessionManager.init();
    expect(bridgeMocks.setAllowMixWithOthers).toHaveBeenCalledWith(false);

    bridgeMocks.setAllowMixWithOthers.mockClear();
    reactiveSettings.androidAllowMixWithOthers = true;
    await nextTick();
    expect(bridgeMocks.setAllowMixWithOthers).toHaveBeenCalledWith(true);
    expect(bridgeMocks.setAllowMixWithOthers).toHaveBeenCalledTimes(1);

    mediaSessionManager.dispose();
    bridgeMocks.setAllowMixWithOthers.mockClear();
    reactiveSettings.androidAllowMixWithOthers = false;
    await nextTick();
    expect(bridgeMocks.setAllowMixWithOthers).not.toHaveBeenCalled();
  });

  it("混播同步 reject 时仅告警不抛未捕获异常", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    bridgeMocks.setAllowMixWithOthers.mockRejectedValueOnce(new Error("bridge unavailable"));
    mediaSessionManager.init();
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledWith(
      "[MediaSession] sync allowMixWithOthers failed:",
      expect.any(Error),
    );
    warn.mockRestore();
  });
});
