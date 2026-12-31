import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const storage = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(() => Promise.resolve()),
}));

vi.mock("localforage", () => ({
  default: {
    createInstance: () => storage,
  },
}));

vi.mock("@/apis/user/netease", () => ({
  fetchLikelist: vi.fn(),
  fetchSubcount: vi.fn(),
  fetchUserAlbums: vi.fn(),
  fetchUserArtists: vi.fn(),
  fetchUserDjs: vi.fn(),
  fetchUserLevel: vi.fn(),
  fetchUserMvs: vi.fn(),
  fetchUserPlaylists: vi.fn(),
  toggleLikeSong: vi.fn(() => Promise.resolve()),
}));

let fetchPlaylistHandler: ((id: string, opts: any) => Promise<any>) | null = null;
vi.mock("@/apis/playlist/netease", () => ({
  fetchPlaylist: vi.fn((id, opts) => {
    if (fetchPlaylistHandler) return fetchPlaylistHandler(id, opts);
    return Promise.resolve();
  }),
  createPlaylist: vi.fn(),
  deletePlaylist: vi.fn(),
  updatePlaylistName: vi.fn(),
  updatePlaylistDesc: vi.fn(),
  addToPlaylist: vi.fn(),
  removeFromPlaylist: vi.fn(),
  subscribePlaylist: vi.fn(),
}));

vi.mock("@/apis/login/netease", () => ({
  fetchLoginStatus: vi.fn(),
  refreshLogin: vi.fn(),
  logoutNetease: vi.fn(),
}));

vi.mock("@/apis/song/netease", () => ({
  songsByIds: vi.fn(() => Promise.resolve([])),
}));

vi.mock("@/utils/embeddedApi", () => ({
  waitForEmbeddedCookieReady: vi.fn(() => Promise.resolve()),
}));

import { fetchLikelist } from "@/apis/user/netease";
import { useUserStore } from "./user";

const createTrack = (id: string, title = id): Track => ({
  id,
  title,
  artists: [],
  source: "netease",
  duration: 180000,
});

describe("user store - 红心列表缓存与防死锁", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    storage.getItem.mockReset();
    storage.setItem.mockClear();
    fetchPlaylistHandler = null;
  });

  it("水合本地缓存成功恢复红心曲目、歌单和 ID 列表", async () => {
    const cachedTracks: Track[] = [createTrack("101", "Song 1"), createTrack("102", "Song 2")];
    storage.getItem.mockImplementation((key: string) => {
      if (key === "liked-playlist") {
        return Promise.resolve({
          playlistId: "pl-1",
          userId: 12345,
          tracks: cachedTracks,
          cachedAt: Date.now(),
        });
      }
      if (key === "liked-song-ids") {
        return Promise.resolve({
          userId: 12345,
          ids: ["101", "102"],
          cachedAt: Date.now(),
        });
      }
      if (key === "playlists") {
        return Promise.resolve({
          userId: 12345,
          playlists: [{ id: "pl-1", name: "我喜欢的音乐", trackCount: 2 }],
          cachedAt: Date.now(),
        });
      }
      return Promise.resolve(null);
    });

    const store = useUserStore();
    store.profile = { userId: 12345, nickname: "Tester" } as any;

    await store.ensureLikedPlaylist();

    expect(store.likedPlaylistTracks).toEqual(cachedTracks);
    expect(store.likedSongIds.has("101")).toBe(true);
    expect(store.likedSongIds.has("102")).toBe(true);
    expect(store.likedPlaylistId).toBe("pl-1");
  });

  it("toggleLike 传入 track 时乐观更新 likedPlaylistTracks 并持久化缓存", async () => {
    const store = useUserStore();
    store.profile = { userId: 12345, nickname: "Tester" } as any;
    store.playlists = [{ id: "pl-1", name: "我喜欢的音乐", trackCount: 0 }] as any;

    const track = createTrack("201", "New Favorite");
    const ok = await store.toggleLike("201", track);

    expect(ok).toBe(true);
    expect(store.likedSongIds.has("201")).toBe(true);
    expect(store.likedPlaylistTracks).toContainEqual(track);
    expect(storage.setItem).toHaveBeenCalledWith(
      "liked-playlist",
      expect.objectContaining({
        playlistId: "pl-1",
        userId: 12345,
        tracks: expect.arrayContaining([expect.objectContaining({ id: "201" })]),
      }),
    );

    // 取消收藏
    const ok2 = await store.toggleLike("201", track);
    expect(ok2).toBe(true);
    expect(store.likedSongIds.has("201")).toBe(false);
    expect(store.likedPlaylistTracks.some((t) => t.id === "201")).toBe(false);
  });

  it("并发覆盖：旧请求被 abort 时 loading 由最新请求收尾复位，且增量持久化批次", async () => {
    const tick = (): Promise<void> =>
      new Promise((resolve) => window.setTimeout(() => resolve(), 0));
    const secondGate: { release?: () => void } = {};
    let calls = 0;

    fetchPlaylistHandler = (_id, opts) => {
      calls += 1;
      if (calls === 1) {
        // 第一批到达后长期挂起，直到被后续请求 abort
        opts.onBatch([createTrack("301", "Batch 1")]);
        return new Promise((_resolve, reject) => {
          opts.signal.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      opts.onBatch([createTrack("401", "Batch 2")]);
      return new Promise<void>((resolve) => {
        secondGate.release = resolve;
      });
    };

    const store = useUserStore();
    store.profile = { userId: 12345, nickname: "Tester" } as any;
    store.playlists = [{ id: "pl-1", name: "我喜欢的音乐", trackCount: 1 }] as any;

    // 第一次加载：请求挂起，loading 置位，首批已增量落盘
    await store.ensureLikedPlaylist();
    await tick();
    expect(store.likedPlaylistTracks.map((track) => track.id)).toEqual(["301"]);
    expect(store.likedPlaylistLoading).toBe(true);
    expect(storage.setItem).toHaveBeenCalledWith("liked-playlist", expect.anything());

    // 第二次加载覆盖并 abort 旧请求：旧请求结束不得提前把 loading 置回，须由最新请求收尾
    await store.ensureLikedPlaylist(true);
    await tick();
    expect(calls).toBe(2);
    expect(store.likedPlaylistLoading).toBe(true);

    secondGate.release?.();
    await tick();

    expect(store.likedPlaylistTracks.map((track) => track.id)).toEqual(["401"]);
    expect(store.likedPlaylistLoading).toBe(false);
  });

  it("离线冷启动：playlists 尚未恢复时，likedPlaylistId 可通过 liked-playlist 缓存回退并正常就绪", async () => {
    storage.getItem.mockImplementation((key: string) => {
      if (key === "liked-playlist") {
        return Promise.resolve({
          playlistId: "offline-pl-999",
          userId: 12345,
          tracks: [createTrack("999", "Offline Song")],
          cachedAt: Date.now(),
        });
      }
      return Promise.resolve(null);
    });

    // 模拟离线网络错误
    fetchPlaylistHandler = () => Promise.reject(new Error("Network offline"));

    const store = useUserStore();
    store.profile = { userId: 12345, nickname: "Tester" } as any;

    expect(store.likedPlaylistId).toBeNull();
    await store.ensureLikedPlaylist();

    // 缓存加载后，likedPlaylistId 自动指向 offline-pl-999
    expect(store.likedPlaylistTracks).toHaveLength(1);
    expect(store.likedPlaylistTracks[0].id).toBe("999");
    expect(store.likedPlaylistId).toBe("offline-pl-999");
    expect(store.likedPlaylistLoading).toBe(false);
  });

  it("syncLikedSongFromNative 就绪后替换 Set 引用并持久化 liked-song-ids 缓存", () => {
    const store = useUserStore();
    store.profile = { userId: 12345, nickname: "Tester" } as any;
    store.likedSongIdsReady = true;
    const prevSet = store.likedSongIds;

    store.syncLikedSongFromNative("501", true);
    expect(store.likedSongIds).not.toBe(prevSet);
    expect(store.likedSongIds.has("501")).toBe(true);
    expect(storage.setItem).toHaveBeenCalledWith(
      "liked-song-ids",
      expect.objectContaining({ userId: 12345, ids: ["501"] }),
    );

    // 重复相同状态不重复写缓存
    storage.setItem.mockClear();
    store.syncLikedSongFromNative("501", true);
    expect(storage.setItem).not.toHaveBeenCalled();

    store.syncLikedSongFromNative("501", false);
    expect(store.likedSongIds.has("501")).toBe(false);
    expect(storage.setItem).toHaveBeenCalledWith(
      "liked-song-ids",
      expect.objectContaining({ userId: 12345, ids: [] }),
    );
  });

  it("syncLikedSongFromNative 未就绪时不覆盖完整缓存，登出态直接忽略", () => {
    const store = useUserStore();
    store.profile = { userId: 12345, nickname: "Tester" } as any;
    store.likedSongIdsReady = false;

    store.syncLikedSongFromNative("502", true);
    expect(store.likedSongIds.has("502")).toBe(true);
    expect(storage.setItem).not.toHaveBeenCalled();

    // 登出后收到迟到的原生收藏事件不得污染内存
    store.clearContent();
    store.profile = null;
    store.syncLikedSongFromNative("503", true);
    expect(store.likedSongIds.size).toBe(0);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("水合缓存期间登出不会把旧账号红心写回内存或置位 ready", async () => {
    let releaseIds: ((val: any) => void) | undefined;
    storage.getItem.mockImplementation((key: string) => {
      if (key === "liked-song-ids") {
        return new Promise((resolve) => {
          releaseIds = resolve;
        });
      }
      return Promise.resolve(null);
    });

    const store = useUserStore();
    store.profile = { userId: 12345, nickname: "Tester" } as any;

    const hydrating = store.ensureLikedPlaylist();
    store.clearContent();
    store.profile = null;
    releaseIds?.({ userId: 12345, ids: ["888"], cachedAt: Date.now() });
    await hydrating;

    expect(store.likedSongIds.size).toBe(0);
    expect(store.likedSongIdsReady).toBe(false);
  });

  it("loadContent 拉取期间登出，晚到的 fetchLikelist 回包不得复活旧账号红心", async () => {
    let releaseLikelist: ((ids: string[]) => void) | undefined;
    vi.mocked(fetchLikelist).mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          releaseLikelist = resolve;
        }),
    );

    const store = useUserStore();
    store.profile = { userId: 12345, nickname: "Tester" } as any;

    const loading = store.loadContent(12345);
    await Promise.resolve();
    store.clearContent();
    store.profile = null;
    releaseLikelist?.(["777"]);
    await loading;

    expect(store.likedSongIds.size).toBe(0);
    expect(store.likedSongIdsReady).toBe(false);
    expect(storage.setItem).not.toHaveBeenCalledWith("liked-song-ids", expect.anything());
  });
});

it("切换账号后旧请求不覆盖新账号歌单和红心，也不提前关闭加载状态", async () => {
  setActivePinia(createPinia());
  storage.getItem.mockResolvedValue(null);
  storage.setItem.mockClear();
  const api = await import("@/apis/user/netease");
  vi.mocked(api.fetchSubcount).mockResolvedValue({ createdPlaylistCount: 1 } as Awaited<
    ReturnType<typeof api.fetchSubcount>
  >);
  const likes = vi.mocked(api.fetchLikelist);
  likes.mockReset();
  const lists = vi.mocked(api.fetchUserPlaylists);
  lists.mockReset();
  let releaseA!: () => void;
  let releaseB!: () => void;
  const waitA = new Promise<void>((resolve) => {
    releaseA = resolve;
  });
  const waitB = new Promise<void>((resolve) => {
    releaseB = resolve;
  });
  likes.mockImplementation(async (uid) => {
    await (uid === 1 ? waitA : waitB);
    return [String(uid)];
  });
  lists.mockImplementation(async (uid) => {
    await (uid === 1 ? waitA : waitB);
    return [{ id: String(uid) }] as Awaited<ReturnType<typeof api.fetchUserPlaylists>>;
  });
  const store = useUserStore();
  store.profile = { userId: 1, nickname: "A" } as NonNullable<typeof store.profile>;
  const a = store.loadContent(1);
  await vi.waitFor(() => expect(lists).toHaveBeenCalledTimes(1));
  store.profile = { userId: 2, nickname: "B" } as NonNullable<typeof store.profile>;
  store.clearContent();
  const b = store.loadContent(2);
  await vi.waitFor(() => expect(lists).toHaveBeenCalledTimes(2));
  releaseA();
  await a;
  expect.soft(store.contentLoading).toBe(true);
  expect.soft(store.playlists).toEqual([]);
  expect.soft(store.likedSongIds.size).toBe(0);
  expect.soft(storage.setItem).not.toHaveBeenCalled();
  releaseB();
  await b;
  expect(store.contentLoading).toBe(false);
  expect([...store.likedSongIds]).toEqual(["2"]);
  expect(store.playlists[0].id).toBe("2");
});

it("退出后旧云盘缓存不再回填，也不启动下一批网络请求", async () => {
  setActivePinia(createPinia());
  const store = useUserStore();
  store.profile = { userId: 8, nickname: "A" } as NonNullable<typeof store.profile>;
  let finish!: (value: unknown) => void;
  storage.getItem.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const sync = store.ensureCloud();
  store.profile = null;
  store.clearContent();
  finish({ userId: 8, tracks: [createTrack("old")], count: 1, size: 1, maxSize: 1 });
  await sync;
  expect(store.cloudTracks).toEqual([]);
  expect(store.cloudCount).toBe(0);
});
it("旧账号点赞失败不能在新账号触发歌单兜底或回滚", async () => {
  setActivePinia(createPinia());
  const store = useUserStore();
  store.profile = { userId: 8, nickname: "A" } as NonNullable<typeof store.profile>;
  const api = await import("@/apis/user/netease");
  const playlist = await import("@/apis/playlist/netease");
  vi.mocked(playlist.addToPlaylist).mockClear();
  let fail!: () => void;
  vi.mocked(api.toggleLikeSong).mockReturnValueOnce(
    new Promise<never>((_, reject) => {
      fail = () => reject(new Error("failed"));
    }),
  );
  const operation = store.toggleLike("old", createTrack("old"));
  store.clearContent();
  store.profile = { userId: 9, nickname: "B" } as NonNullable<typeof store.profile>;
  store.playlists = [{ id: "B" }] as typeof store.playlists;
  fail();
  expect(await operation).toBe(false);
  expect(playlist.addToPlaylist).not.toHaveBeenCalled();
  expect(store.likedPlaylistTracks).toEqual([]);
});
it.each([
  [null, 1],
  [2, 1],
  [2, undefined],
])("当前账号 %s 不载入无法核实归属的红心缓存 %s", async (uid, owner) => {
  setActivePinia(createPinia());
  const store = useUserStore();
  if (uid) store.profile = { userId: uid, nickname: "Test" } as NonNullable<typeof store.profile>;
  storage.getItem.mockImplementation(async (key: string) =>
    key === "liked-playlist"
      ? { userId: owner, playlistId: "old", tracks: [createTrack("A")] }
      : null,
  );
  await store.ensureLikedPlaylist();
  expect(store.likedPlaylistTracks).toEqual([]);
  expect(store.likedPlaylistId).toBeNull();
});
