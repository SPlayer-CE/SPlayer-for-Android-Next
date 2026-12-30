import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, nextTick, shallowReactive } from "vue";
import {
  mediaSessionManager as manager,
  type AndroidNativeCustomActionEvent,
} from "./MediaSessionManager";

const track = { source: "netease", id: "42" };
const user = shallowReactive({
  likedSongIds: new Set<string>(),
  likedSongIdsReady: true,
  syncLikedSongFromNative(trackId: string, liked: boolean) {
    if (liked === user.likedSongIds.has(trackId)) return;
    const next = new Set(user.likedSongIds);
    if (liked) next.add(trackId);
    else next.delete(trackId);
    user.likedSongIds = next;
  },
});
const android = {
  onCustomAction: vi.fn<(handler: (event: AndroidNativeCustomActionEvent) => void) => void>(),
  updateNotificationPrefs: vi.fn(),
  updateMetadata: vi.fn(),
};
vi.mock("@/services/bridge", () => ({
  isAndroidNative: true,
  default: {
    get android() {
      return android;
    },
  },
}));
vi.mock("@/stores/user", () => ({ useUserStore: () => user }));
vi.mock("@/stores/media", () => ({ useMediaStore: () => ({ track, setTrack: vi.fn() }) }));
vi.mock("@/stores/queue", () => ({
  get queue() {
    return { value: [track] };
  },
}));
vi.mock("@/stores/status", () => ({ useStatusStore: () => ({}) }));
vi.mock("@/stores/settings", () => ({ useSettingsStore: () => ({ player: {}, system: {} }) }));
vi.mock("@/services/lyric/loader", () => ({ beginLoad: vi.fn(), loadForTrack: vi.fn() }));
vi.mock("@/composables/useLanSyncRole", () => ({ isLanSyncReceiver: () => false }));
vi.mock("@/composables/lanSyncRemote", () => ({}));
vi.mock("@/services/togetherSession", () => ({}));
vi.mock("./fm", () => ({}));

describe("Android 红心同步", () => {
  beforeEach(() => {
    track.source = "netease";
    user.likedSongIds = new Set();
    user.likedSongIdsReady = true;
    vi.spyOn(manager, "syncAndroidApiContext").mockResolvedValue();
  });
  afterEach(() => manager.dispose());

  it.each([true, false])("切歌快照不能覆盖账号状态 %s", async (liked) => {
    if (liked) user.likedSongIds.add(track.id);
    await manager.applyNativeTrackChanged(0, !liked, "index", undefined, true);
    expect(user.likedSongIds.has(track.id)).toBe(liked);
    expect(android.updateMetadata).toHaveBeenCalledWith({ track, liked });
  });

  it("账号未加载时保留原生快照，空列表就绪后单次纠正通知栏", async () => {
    user.likedSongIdsReady = false;
    manager.init();
    await manager.applyNativeTrackChanged(0, true, "index", undefined, true);
    expect(user.likedSongIds.size).toBe(0);
    expect(android.updateMetadata).toHaveBeenCalledWith({ track, liked: true });
    user.likedSongIdsReady = true;
    await nextTick();
    expect(android.updateMetadata).toHaveBeenLastCalledWith({ track, liked: false });
    expect(android.updateMetadata).toHaveBeenCalledTimes(2);
  });

  it("登出清空红心列表时熄灭通知栏红心", async () => {
    user.likedSongIds = new Set([track.id]);
    manager.init();
    user.likedSongIds = new Set();
    user.likedSongIdsReady = false;
    await nextTick();
    expect(android.updateMetadata).toHaveBeenCalledWith({ track, liked: false });
    expect(android.updateMetadata).toHaveBeenCalledTimes(1);
  });

  it("通知栏仅在当前网易云曲目操作成功时响应式更新红心", () => {
    manager.init();
    const emit = android.onCustomAction.mock.calls[0][0];
    const liked = computed(() => user.likedSongIds.has(track.id));
    const event = { action: "favorite", songId: 42, success: true, liked: true } as const;
    expect(liked.value).toBe(false);
    emit(event);
    expect(liked.value).toBe(true);
    emit({ ...event, liked: false });
    expect(liked.value).toBe(false);
    emit({ ...event, success: false });
    track.source = "qqmusic";
    emit(event);
    expect(user.likedSongIds.size).toBe(0);
  });
});
