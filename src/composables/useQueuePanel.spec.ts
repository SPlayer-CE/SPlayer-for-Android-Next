import { createPinia, setActivePinia } from "pinia";
import { effectScope, ref } from "vue";
import { beforeEach, expect, it, vi } from "vitest";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { queue, setQueue } from "@/stores/queue";
import * as playback from "@/services/playback";
import { useQueuePanel } from "./useQueuePanel";
import { handleEvent } from "@/core/player/events";
import * as player from "@/core/player";
import { mediaSessionManager } from "@/core/player/MediaSessionManager";

const {
  cleanup,
  stop,
  play,
  syncApiContext,
  updateQueueContext,
  updateNotificationPrefs,
  setAllowMixWithOthers,
  remote,
  room,
  edit,
  beginLoad,
  platformState,
  desktopStop,
  fmSkipTo,
} = vi.hoisted(() => ({
  fmSkipTo: vi.fn(),
  cleanup: vi.fn().mockResolvedValue({ paused: true }),
  stop: vi.fn().mockResolvedValue({ success: true }),
  play: vi.fn().mockResolvedValue({ success: true }),
  syncApiContext: vi.fn().mockResolvedValue(undefined),
  updateQueueContext: vi.fn().mockResolvedValue(undefined),
  updateNotificationPrefs: vi.fn().mockResolvedValue(undefined),
  setAllowMixWithOthers: vi.fn().mockResolvedValue(undefined),
  remote: vi.fn(() => false),
  room: vi.fn(() => false),
  edit: vi.fn(),
  beginLoad: vi.fn(),
  platformState: { isAndroid: true, isAndroidNative: true, isAndroidPreview: false },
  desktopStop: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock("@/utils/platform", () => ({
  get isAndroid() {
    return platformState.isAndroid;
  },
  get isAndroidNative() {
    return platformState.isAndroidNative;
  },
  get isAndroidPreview() {
    return platformState.isAndroidPreview;
  },
}));
vi.mock("@capacitor/core", async (original) => ({
  ...(await original<typeof import("@capacitor/core")>()),
  registerPlugin: () => ({
    stop,
    play,
    cleanup,
    syncApiContext,
    updateQueueContext,
    updateNotificationPrefs,
    setAllowMixWithOthers,
  }),
}));
vi.mock("vue-i18n", async (original) => ({
  ...(await original<typeof import("vue-i18n")>()),
  useI18n: () => ({ t: String }),
}));
vi.mock("@/services/togetherSession", () => ({
  ownsTogetherPlayback: room,
  editTogetherQueue: edit,
}));
vi.mock("./useLanSyncRole", () => ({
  isLanSyncReceiver: remote,
  getLanSyncHostIp: () => null,
  onLanSyncRoleChanged: () => () => {},
}));
vi.mock("./useLanHostQueue", () => ({ refreshLanHostQueue: vi.fn() }));
vi.mock("@/services/lyric/loader", () => ({
  watchLyricPreference: vi.fn(),
  beginLoad,
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    lyric: {},
    preset: {},
    player: { songLevel: "hq", allowTrialPlay: false },
    system: { cache: { songCache: { enabled: false } } },
    androidMediaControllerEnabled: true,
    androidMediaControllerDesktopLyricEnabled: false,
    androidCarBluetoothLyricsEnabled: false,
    androidAllowMixWithOthers: false,
  }),
}));
vi.mock("@/stores/theme", () => ({ useThemeStore: () => ({ coverColor: null }) }));
vi.mock("@/core/player/fm", () => ({ skipTo: fmSkipTo }));
vi.mock("@/apis/song/netease", () => ({ songsByIds: vi.fn() }));

const clear = () => {
  const scope = effectScope();
  scope.run(() => useQueuePanel({ listRef: ref(null) }).clearAll());
  scope.stop();
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  platformState.isAndroid = true;
  platformState.isAndroidNative = true;
  platformState.isAndroidPreview = false;
  (
    window as unknown as {
      api?: { player?: { stop: typeof desktopStop }; lyric?: { update: () => void } };
    }
  ).api = {
    player: { stop: desktopStop },
    lyric: { update: vi.fn() },
  };
  const track = { id: "1", title: "A", source: "netease" as const, artists: [], duration: 60000 };
  setQueue([track]);
  useMediaStore().setTrack(track);
  useStatusStore().$patch({
    state: "playing",
    position: 2000,
    duration: 60000,
    playIndex: 0,
    currentSource: "old",
    fmMode: false,
    heartMode: false,
    heartModeGeneration: 0,
  });
  playback.setDuration(60000);
  playback.setCurrentTime(2000);
});

it("清空普通队列同步归零两套时钟、清理模式与在途歌词并卸载原生媒体项", () => {
  useStatusStore().$patch({
    fmMode: true,
    heartMode: true,
    heartModeGeneration: 3,
  });
  clear();
  expect(queue.value).toEqual([]);
  expect(useMediaStore().track).toBeNull();
  expect(useStatusStore()).toMatchObject({
    playIndex: -1,
    position: 0,
    duration: 0,
    currentSource: null,
    fmMode: false,
    heartMode: false,
    heartModeGeneration: 0,
  });
  expect(playback.getDuration()).toBe(0);
  expect(playback.getCurrentTime()).toBe(0);
  expect(beginLoad).toHaveBeenCalledOnce();
  expect(cleanup).toHaveBeenCalledOnce();
  expect(stop).not.toHaveBeenCalled();
});

it("清空后忽略迟到的 status/position/error/ended/seek/audioFormatChanged，新曲装载后恢复", async () => {
  const next = { ...queue.value[0], id: "2", duration: 90000 };
  const playing = (duration: number) =>
    handleEvent({
      type: "status",
      data: { state: "playing", position: 1000, duration, volume: 1, speed: 1, isFinished: false },
    });
  useStatusStore().repeatMode = "one";
  clear();
  await handleEvent({ type: "error", error: "stale" });
  await handleEvent({ type: "ended" });
  await handleEvent({ type: "seek", data: { position: 5000 } });
  await handleEvent({
    type: "audioFormatChanged",
    data: {
      trackKey: "netease:1",
      quality: {
        codec: "flac",
        sampleRate: 44100,
        bitsPerSample: 16,
        channels: 2,
        bitRate: 900000,
      },
    },
  });
  await playing(60000);
  await handleEvent({ type: "position", data: { position: 2000, duration: 60000 } });

  expect(useStatusStore()).toMatchObject({ position: 0, duration: 0, state: "stopped" });
  expect(play).not.toHaveBeenCalled();

  // 重新装载同一首曲目不应命中清空后迟到音质
  useMediaStore().setTrack({
    id: "1",
    title: "A",
    source: "netease",
    artists: [],
    duration: 60000,
  });
  expect(useMediaStore().decodedQuality).toBeUndefined();

  setQueue([next]);
  useMediaStore().setTrack(next);
  await playing(90000);
  expect(useStatusStore()).toMatchObject({ position: 1000, duration: 90000, state: "playing" });
});

it("在途 syncAndroidPlaybackContext 若在 await 期间被清空则放弃回填原生队列", async () => {
  let resolveApi!: () => void;
  syncApiContext.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        resolveApi = resolve;
      }),
  );
  const pushing = mediaSessionManager.syncAndroidPlaybackContext();
  await Promise.resolve();
  clear();
  resolveApi();
  await pushing;
  expect(updateQueueContext).not.toHaveBeenCalled();
});

it("在途 syncAndroidPlaybackContext 若在 await 期间仅因 patchCover 替换同曲对象引用，仍正常回填原生队列", async () => {
  let resolveApi!: () => void;
  syncApiContext.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        resolveApi = resolve;
      }),
  );
  const media = useMediaStore();
  const previousTrack = media.track;
  const pushing = mediaSessionManager.syncAndroidPlaybackContext();
  await Promise.resolve();
  media.patchCover("https://example.com/cover.jpg");
  expect(media.track).not.toBe(previousTrack);
  expect(media.track?.id).toBe(previousTrack?.id);
  expect(media.track?.source).toBe(previousTrack?.source);
  resolveApi();
  await pushing;
  expect(updateQueueContext).toHaveBeenCalledTimes(1);
});

it("在途 applyNativeFmTrackChanged 若在 await fm.skipTo 期间被清空则放弃回填旧曲", async () => {
  useStatusStore().fmMode = true;
  let resolveSkip!: (track: {
    id: string;
    title: string;
    source: "netease";
    artists: never[];
    duration: number;
  }) => void;
  fmSkipTo.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSkip = resolve;
      }),
  );
  const pending = mediaSessionManager.applyNativeFmTrackChanged({
    action: "trackChanged",
    songId: 100,
    url: "http://old",
    title: "Old",
    playbackGeneration: 5,
  });
  await Promise.resolve();
  clear();
  resolveSkip({ id: "100", title: "Old", source: "netease", artists: [], duration: 60000 });
  await pending;
  expect(useMediaStore().track).toBeNull();
  expect(useStatusStore().currentSource).toBeNull();
  expect(useStatusStore().fmMode).toBe(false);
});

it("普通停止保留队列和当前媒体项", async () => {
  await player.stop();
  expect(stop).toHaveBeenCalledOnce();
  expect(cleanup).not.toHaveBeenCalled();
  expect(useMediaStore().track?.id).toBe("1");
  expect(queue.value).toHaveLength(1);
});

it("桌面端清空队列走 bridge.player.stop 而不调用原生 cleanup", async () => {
  vi.resetModules();
  platformState.isAndroid = false;
  platformState.isAndroidNative = false;
  const freshPanel = await import("./useQueuePanel");
  const scope = effectScope();
  scope.run(() => freshPanel.useQueuePanel({ listRef: ref(null) }).clearAll());
  scope.stop();
  expect(desktopStop).toHaveBeenCalledOnce();
  expect(cleanup).not.toHaveBeenCalled();
});

it.each(["LAN", "房间"])("%s 队列不清除本机播放", (mode) => {
  remote.mockReturnValueOnce(mode === "LAN");
  if (mode === "房间") room.mockReturnValueOnce(true);
  clear();
  expect(queue.value).toHaveLength(1);
  expect(useStatusStore().duration).toBe(60000);
  expect(cleanup).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
  if (mode === "房间") expect(edit).toHaveBeenCalledWith({ action: "clear" });
});
