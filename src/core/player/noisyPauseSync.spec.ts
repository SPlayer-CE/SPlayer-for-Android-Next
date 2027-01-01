import { nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mediaSessionManager } from "./MediaSessionManager";

const { setPauseOnDeviceSwitch, settings } = vi.hoisted(() => ({
  setPauseOnDeviceSwitch: vi.fn().mockResolvedValue({ success: true }),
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
}));

const reactiveSettings = reactive(settings);

vi.mock("@/stores/settings", () => ({ useSettingsStore: () => reactiveSettings }));
vi.mock("@/stores/queue", () => ({ queue: { value: [] } }));
vi.mock("@/stores/status", () => ({ useStatusStore: () => ({ currentSource: null }) }));
vi.mock("@/stores/user", () => ({ useUserStore: () => ({ cookie: "" }) }));
vi.mock("@/stores/plugins", () => ({ usePluginsStore: () => ({ enabledAudioSources: {} }) }));
vi.mock("@/services/bridge", () => ({
  isAndroidNative: true,
  isAndroid: true,
  default: {
    player: { setPauseOnDeviceSwitch },
    android: {
      onCustomAction: () => () => {},
      updateNotificationPrefs: vi.fn().mockResolvedValue(undefined),
      syncApiContext: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  reactiveSettings.player.pauseOnDeviceSwitch = true;
});

afterEach(() => {
  mediaSessionManager.dispose();
});

describe("N13 拔耳机/断蓝牙暂停开关同步", () => {
  it("初始化即时同步并响应设置切换，dispose 后停止同步", async () => {
    mediaSessionManager.init();
    expect(setPauseOnDeviceSwitch).toHaveBeenCalledWith(true);

    reactiveSettings.player.pauseOnDeviceSwitch = false;
    await nextTick();
    expect(setPauseOnDeviceSwitch).toHaveBeenLastCalledWith(false);

    mediaSessionManager.dispose();
    setPauseOnDeviceSwitch.mockClear();
    reactiveSettings.player.pauseOnDeviceSwitch = true;
    await nextTick();
    expect(setPauseOnDeviceSwitch).not.toHaveBeenCalled();
  });
});
