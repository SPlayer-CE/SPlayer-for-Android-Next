import type { Track } from "@shared/types/player";
import type {
  TogetherClipboardInvite,
  TogetherControl,
  TogetherInboxInvite,
  TogetherInvitePreview,
  TogetherResult,
  TogetherSnapshot,
  TogetherSong,
} from "@shared/types/together";
import {
  applyTogetherPlayback,
  discardPreparedTogetherPlayback,
  disposeTogetherPlayback,
  prepareTogetherPlayback,
} from "@/services/togetherPlayback";
import { TogetherControls } from "@/services/togetherControl";
import {
  clearTogetherSession,
  readTogetherPlayback,
  setTogetherAddHandler,
  setTogetherControlHandler,
  setTogetherPlayHandler,
  setTogetherQueueHandler,
} from "@/services/togetherSession";
import { useHistoryStore } from "./history";
import { useSettingsStore } from "./settings";
import { useUserStore } from "./user";
import { useTogetherDialog } from "@/composables/useTogetherDialog";
import { getCurrentTime } from "@/services/playback";
import { toast, type ToastInstance } from "@/composables/useToast";
import i18n from "@/i18n";
import bridge from "@/services/bridge";

/** 房间快照轮询间隔：与内嵌 API 的 2 秒队列/指令拉取节奏一致 */
const POLL_INTERVAL_MS = 2000;

const emptySnapshot = (): TogetherSnapshot => ({
  connected: false,
  status: "alone",
  roomId: "",
  members: [],
  songs: [],
  songId: "",
  playing: false,
  progressMs: 0,
  updatedAt: 0,
});

export const useTogetherStore = defineStore("together", () => {
  const snapshot = shallowRef<TogetherSnapshot>(emptySnapshot());
  const candidates = shallowRef<TogetherSong[]>([]);
  const invitedPeerId = ref("");
  const busy = ref(false);
  const recommendationsLoading = ref(false);
  const error = ref("");
  /** 好友消息未读总数（随轮询下发，侧边栏与顶栏角标使用） */
  const socialUnread = ref(0);
  let started = false;
  let pollTimer = 0;
  let polling = false;
  let rev = -1;
  let epoch = 0;
  let historyWatch: (() => void) | null = null;
  let additionToast: ToastInstance | null = null;
  /** 已提示过的邀请标识，避免同一邀请反复弹窗 */
  const seenInvites = new Set<string>();
  let inboxBaseline = false;

  /** 新邀请到达时弹出预览；首轮只建立基线，不补弹历史邀请。 */
  const notifyIncomingInvites = (inbox: TogetherInboxInvite[]): void => {
    const keyOf = (invite: TogetherInboxInvite): string =>
      `${invite.peerId}:${invite.invitation.roomId}:${invite.time}`;
    if (!inboxBaseline) {
      inboxBaseline = true;
      for (const invite of inbox) seenInvites.add(keyOf(invite));
      return;
    }
    const selfId = String(useUserStore().profile?.userId || "");
    const dialog = useTogetherDialog();
    for (const invite of inbox) {
      const key = keyOf(invite);
      if (seenInvites.has(key)) continue;
      seenInvites.add(key);
      if (invite.invitation.inviterId === selfId || dialog.open.value) continue;
      dialog.showInvitation({ url: "", marked: false, invitation: invite.invitation });
    }
    while (seenInvites.size > 200) seenInvites.delete(seenInvites.values().next().value!);
  };

  const recommendations = computed(() => {
    const queued = new Set(snapshot.value.songs.map((song) => song.id));
    return candidates.value.filter((song) => !queued.has(song.id));
  });

  const call = <T>(operation: string, body?: Record<string, unknown>): Promise<TogetherResult<T>> =>
    bridge.together.call<T>(operation, body);

  const unwrap = <T>(result: TogetherResult<T>): T => {
    if (!result.ok) throw new Error(result.error);
    return result.data;
  };

  const makeControls = (): TogetherControls =>
    new TogetherControls({
      publish: (next, localSeek, seekEcho) => {
        if (next.roomId !== snapshot.value.roomId) {
          invitedPeerId.value = "";
          candidates.value = [];
        }
        snapshot.value = next;
        applyTogetherPlayback(
          next,
          (message) => {
            error.value = message;
          },
          localSeek,
          seekEcho,
        );
      },
      send: (input) => call<TogetherSnapshot>("control", { ...input }),
      refresh: () => call<TogetherSnapshot>("connect"),
      position: getCurrentTime,
    });
  let controls = makeControls();

  /** 拉取最新快照并上报本机实际播放状态；无变化时不返回快照。 */
  async function poll(): Promise<void> {
    if (polling || !started) return;
    polling = true;
    const current = epoch;
    try {
      const result = await call<{
        snapshot?: TogetherSnapshot;
        rev: number;
        inbox?: TogetherInboxInvite[];
        unread?: number;
      }>("sync", {
        playback: readTogetherPlayback(),
        rev,
        visible: document.visibilityState === "visible",
      });
      if (current !== epoch) return;
      if (!result.ok) {
        // 设置里关闭功能后内嵌 API 不再提供房间，本地一并收尾
        if (result.error === "disabled") disable();
        return;
      }
      rev = result.data.rev;
      socialUnread.value = result.data.unread ?? 0;
      notifyIncomingInvites(result.data.inbox ?? []);
      const next = result.data.snapshot;
      if (!next) return;
      error.value = next.error || "";
      controls.ingest(next);
    } catch {
      /* 内嵌 API 暂不可用时下一轮重试 */
    } finally {
      polling = false;
    }
  }

  function start(): void {
    if (started) return;
    started = true;
    setTogetherControlHandler(controlRequest);
    setTogetherAddHandler(addPlaylist);
    setTogetherPlayHandler(playPlaylist);
    setTogetherQueueHandler(editQueue);
    const history = useHistoryStore();
    const settings = useSettingsStore();
    void history.load();
    historyWatch = watch(
      [
        () => snapshot.value.roomId,
        () => snapshot.value.playbackOwned,
        () => settings.system.player.togetherSongSource,
        () => history.tracks,
      ],
      () => {
        if (
          !snapshot.value.playbackOwned ||
          settings.system.player.togetherSongSource !== "history"
        )
          return;
        const ids = history.tracks
          .filter((track) => track.source === "netease" && !track.cloud)
          .slice(0, 500)
          .map((track) => track.id);
        void call("historyCandidates", { songIds: ids }).catch(() => {});
      },
      { immediate: true },
    );
    pollTimer = window.setInterval(() => void poll(), POLL_INTERVAL_MS);
    void poll();
  }

  /** 释放全部本地状态；不替用户退出房间。 */
  function dispose(): void {
    epoch++;
    started = false;
    polling = false;
    window.clearInterval(pollTimer);
    historyWatch?.();
    historyWatch = null;
    controls.dispose();
    additionToast?.close();
    additionToast = null;
    clearTogetherSession();
    disposeTogetherPlayback();
    candidates.value = [];
    invitedPeerId.value = "";
    busy.value = false;
    recommendationsLoading.value = false;
    rev = -1;
    seenInvites.clear();
    inboxBaseline = false;
    socialUnread.value = 0;
    error.value = "";
    snapshot.value = emptySnapshot();
    controls = makeControls();
  }

  /** 页面卸载不撤销已加入的房间；未接管任何房间时直接停止。 */
  function stop(): void {
    if (snapshot.value.playbackOwned) return;
    dispose();
    void call("stop").catch(() => {});
  }

  /** 功能关闭或退出登录：内嵌 API 收到 disabled 时会离开并释放房间，本地同步收尾。 */
  function disable(): void {
    if (!started && !snapshot.value.roomId) return;
    dispose();
    void call("stop").catch(() => {});
  }

  async function run(
    operation: () => Promise<TogetherResult<TogetherSnapshot>>,
    commit = true,
  ): Promise<boolean> {
    if (busy.value) return false;
    const current = epoch;
    prepareTogetherPlayback();
    busy.value = true;
    error.value = "";
    try {
      const next = unwrap(await operation());
      if (current !== epoch) return false;
      if (commit) controls.ingest(next);
      return true;
    } catch (reason) {
      if (current === epoch) error.value = reason instanceof Error ? reason.message : "offline";
      return false;
    } finally {
      if (current === epoch) {
        busy.value = false;
        if (!snapshot.value.playbackOwned) discardPreparedTogetherPlayback();
      }
    }
  }

  const connect = (): Promise<boolean> => run(() => call<TogetherSnapshot>("connect"));

  async function create(peerId?: string): Promise<boolean> {
    const success = await run(() =>
      call<TogetherSnapshot>("create", { peerId, playback: readTogetherPlayback() }),
    );
    if (success && peerId) invitedPeerId.value = peerId;
    return success;
  }

  async function invite(peerId: string): Promise<boolean> {
    const success = await run(() => call<TogetherSnapshot>("invite", { peerId }));
    if (success) invitedPeerId.value = peerId;
    return success;
  }

  const replace = (roomId: string): Promise<boolean> =>
    run(() => call<TogetherSnapshot>("replace", { roomId }));
  const takeOver = (roomId: string): Promise<boolean> =>
    run(() => call<TogetherSnapshot>("takeOver", { roomId }));
  const closeExternal = (roomId: string): Promise<boolean> =>
    run(() => call<TogetherSnapshot>("closeExternal", { roomId }));
  const joinLink = (invitation: { roomId: string; inviterId: string }): Promise<boolean> =>
    run(() => call<TogetherSnapshot>("joinLink", { ...invitation }));
  const acceptInbox = (invite: TogetherInboxInvite): Promise<boolean> =>
    run(() =>
      call<TogetherSnapshot>("accept", {
        peerId: invite.peerId,
        roomId: invite.invitation.roomId,
        inviterId: invite.invitation.inviterId,
      }),
    );

  const leave = (): Promise<boolean> => run(() => call<TogetherSnapshot>("leave"));
  const setHeartRecommendation = (enabled: boolean): Promise<boolean> =>
    run(() => call<TogetherSnapshot>("setHeartRecommendation", { enabled }));

  async function invitationLink(): Promise<string | null> {
    if (busy.value) return null;
    const current = epoch;
    busy.value = true;
    error.value = "";
    try {
      const link = unwrap(await call<string>("invitationLink"));
      return current === epoch ? link : null;
    } catch (reason) {
      if (current === epoch) error.value = reason instanceof Error ? reason.message : "offline";
      return null;
    } finally {
      if (current === epoch) busy.value = false;
    }
  }

  async function controlRequest(input: TogetherControl): Promise<TogetherResult<TogetherSnapshot>> {
    let result: TogetherResult<TogetherSnapshot> = { ok: false, error: "rate-limited" };
    await run(async () => {
      result = await controls.control(input);
      return result;
    }, false);
    return result;
  }

  const control = async (input: TogetherControl): Promise<boolean> =>
    (await controlRequest(input)).ok;

  /** 加歌提示共用一次操作生命周期；迟到响应不能给新房间弹成功提示。 */
  const runAddition = async (
    operation: () => Promise<TogetherResult<TogetherSnapshot>>,
  ): Promise<boolean> => {
    if (busy.value) return false;
    const current = epoch,
      roomId = snapshot.value.roomId;
    const notice = toast.loading(i18n.global.t("together.adding"), { duration: 0 });
    additionToast = notice;
    try {
      const success = await run(operation);
      if (current === epoch && roomId === snapshot.value.roomId) {
        if (success) toast.success(i18n.global.t("together.addedToRoom"));
        else if (error.value)
          toast.error(i18n.global.t(`together.errors.${error.value}`, error.value));
      }
      return success;
    } finally {
      notice.close();
      if (additionToast === notice) additionToast = null;
    }
  };

  const add = (songId: string): Promise<boolean> =>
    runAddition(() => call<TogetherSnapshot>("add", { songId }));

  /** 复用已有歌单数据，一次请求增量加入；失败不自动逐曲补发。 */
  const addPlaylist = async (tracks: readonly Track[]): Promise<boolean> => {
    if (busy.value || !snapshot.value.playbackOwned) return false;
    const queued = new Set(snapshot.value.songs.map((song) => song.id));
    const ids = [
      ...new Set(
        tracks
          .filter((track) => track.source === "netease" && !track.cloud)
          .map((track) => track.id),
      ),
    ].filter((id) => !queued.has(id));
    if (!ids.length) {
      error.value = tracks.some((track) => track.source === "netease" && !track.cloud)
        ? "no-new-room-songs"
        : "room-songs-only";
      toast.info(i18n.global.t(`together.errors.${error.value}`));
      return false;
    }
    if (ids.length + queued.size > 500) {
      error.value = "queue-full";
      toast.warning(i18n.global.t("together.errors.queue-full"));
      return false;
    }
    return runAddition(() => call<TogetherSnapshot>("addMany", { songIds: ids }));
  };

  /** 一次请求将整份列表增量加入并播放；忙碌与失败提示由同一操作负责。 */
  async function playPlaylist(tracks: readonly Track[], index: number): Promise<boolean> {
    const ids = tracks.map((track) => track.id);
    const success = await run(() =>
      call<TogetherSnapshot>("play", { songIds: ids, startIndex: index }),
    );
    if (!success && error.value)
      toast.error(i18n.global.t(`together.errors.${error.value}`, error.value));
    return success;
  }

  async function editQueue(
    input: import("@shared/types/together").TogetherQueueEdit,
  ): Promise<boolean> {
    const success = await run(() => call<TogetherSnapshot>("editQueue", { ...input }));
    if (!success && error.value)
      toast.error(i18n.global.t(`together.errors.${error.value}`, error.value));
    return success;
  }

  async function loadRecommendations(): Promise<void> {
    if (busy.value || recommendationsLoading.value) return;
    const current = epoch;
    const roomId = snapshot.value.roomId;
    // 推荐读取不应阻止暂停、拖动或退出房间。
    recommendationsLoading.value = true;
    error.value = "";
    try {
      const songs = unwrap(await call<TogetherSong[]>("recommendations"));
      if (current === epoch && roomId === snapshot.value.roomId) candidates.value = songs;
    } catch (reason) {
      if (current === epoch && roomId === snapshot.value.roomId)
        error.value = reason instanceof Error ? reason.message : "offline";
    } finally {
      if (current === epoch) recommendationsLoading.value = false;
    }
  }

  /** 会话列表里的待接受邀请；只读最新消息，不拉历史。 */
  async function loadInbox(): Promise<TogetherInboxInvite[]> {
    return unwrap(await call<TogetherInboxInvite[]>("inbox"));
  }

  /** 解析 163cn.tv 短链指向的房间。 */
  async function resolveLink(url: string): Promise<{
    url: string;
    invitation: { roomId: string; inviterId: string } | null;
    songId?: string;
  }> {
    return unwrap(await call("resolveLink", { url }));
  }

  const previewInvite = (invite: TogetherClipboardInvite): Promise<TogetherInvitePreview> =>
    call<TogetherInvitePreview>("previewInvite", {
      roomId: invite.invitation?.roomId,
      inviterId: invite.invitation?.inviterId,
      songId: invite.songId,
    }).then(unwrap);

  return {
    snapshot,
    invitedPeerId,
    recommendations,
    recommendationsLoading,
    busy,
    error,
    socialUnread,
    start,
    stop,
    disable,
    connect,
    create,
    invite,
    invitationLink,
    replace,
    takeOver,
    closeExternal,
    joinLink,
    acceptInbox,
    leave,
    setHeartRecommendation,
    control,
    add,
    addPlaylist,
    loadRecommendations,
    loadInbox,
    resolveLink,
    previewInvite,
  };
});
