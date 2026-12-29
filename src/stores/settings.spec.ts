import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/bridge", () => {
  const noop = () => () => {};
  return {
    isAndroid: false,
    pushDynamicIslandConfig: vi.fn(),
    default: {
      config: {
        getAll: vi.fn(async () => ({})),
        set: vi.fn(async () => {}),
      },
      window: {
        onDesktopLyricVisibilityChange: vi.fn(noop),
        onDynamicIslandVisibilityChange: vi.fn(noop),
        onTaskbarLyricVisibilityChange: vi.fn(noop),
        isDesktopLyricOpen: vi.fn(async () => false),
        isDynamicIslandOpen: vi.fn(async () => false),
        isTaskbarLyricOpen: vi.fn(async () => false),
      },
      desktopLyric: {
        onConfigChange: vi.fn(noop),
      },
      dynamicIsland: {
        onConfigChange: vi.fn(noop),
      },
      player: {
        setSpectrumAlgorithm: vi.fn(async () => {}),
        setFadeDuration: vi.fn(async () => {}),
        setEqualizerBands: vi.fn(async () => {}),
        setPreampGain: vi.fn(async () => {}),
        setEqualizerEnabled: vi.fn(async () => {}),
      },
      android: {
        getAppIcon: vi.fn(async () => "green"),
        setAppIcon: vi.fn(async () => {}),
      },
    },
  };
});

vi.mock("@/plugins/androidCache", () => ({
  AndroidCache: {
    setMaxBytes: vi.fn(async () => {}),
  },
}));

import { useSettingsStore } from "./settings";

describe("settings store 默认值", () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it("Android 波浪进度条（wavyProgressBar）默认关闭", () => {
    const settings = useSettingsStore();
    expect(settings.appearance.wavyProgressBar).toBe(false);
  });
});
