import type { PlaybackContext, Track } from "@shared/types/player";
import type { TogetherSnapshot } from "@shared/types/together";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import * as queue from "@/stores/queue";
import { clearLocalSeek, markSeek } from "@/core/player";
import { mediaSessionManager } from "@/core/player/MediaSessionManager";
import bridge, { waitForAndroidEmbeddedApi } from "@/services/bridge";
import { beginLoad as beginLyricLoad } from "@/services/lyric/loader";
import { getCurrentTime, setCurrentTime, setDuration, setPlaying } from "./playback";
import { setTogetherSession } from "./togetherSession";

/** 原生起播终局等待上限（毫秒）：trackChanged / error 迟迟不到时复位加载态 */
const NATIVE_LOAD_TIMEOUT_MS = 20_000;
/** 房间歌曲加载失败后的重试冷却（毫秒） */
const LOAD_RETRY_MS = 15_000;

let pending: TogetherSnapshot | null = null;
let applying = false;
let generation = 0;
let roomId = "";
let queueKey = "";
let identity = "";
let failedKey = "";
let retryAt = 0;
let reportError: ((error: string) => void) | undefined;
let localSeekPending = false;
let localSeekSerial = 0;
/** 当前已下发给原生的房间歌曲标识（房间 + 歌曲） */
let loadedKey = "";
/** 原生解析失败：冷却结束后重新装载房间歌曲 */
let nativeFailed = false;
let loadTimeout = 0;

/** 在接管房间播放前记录普通播放位置；已在房间中时不会覆盖原队列状态。 */
export const prepareTogetherPlayback = (): void => {
  const status = useStatusStore();
  queue.prepareTemporaryPlayback({
    playIndex: status.playIndex,
    position: status.position,
    duration: status.duration,
    repeatMode: status.repeatMode,
    shuffleMode: status.shuffleMode,
    heartMode: status.heartMode,
    fmMode: status.fmMode,
  });
};

export const discardPreparedTogetherPlayback = (): void => {
  queue.discardPreparedPlayback();
};

/** 原生上报房间歌曲解析失败；暂停并提示，不自动向对方切歌。 */
export const notifyTogetherAudioUnavailable = (): void => {
  nativeFailed = true;
  failedKey = loadedKey;
  retryAt = Date.now() + LOAD_RETRY_MS;
  reportError?.("room-audio-unavailable");
};

const restoreRoomQueue = (): void => {
  const previous = queue.restoreTemporaryQueue();
  if (!previous) return;
  // 退出房间后，旧歌词请求也必须失效，避免迟到内容写入恢复的普通歌曲。
  beginLyricLoad();
  const status = useStatusStore();
  Object.assign(status, previous, { currentSource: null, state: "stopped", trackLoading: false });
  const media = useMediaStore();
  media.clear();
  const entry = queue.getQueueItem(previous.playIndex);
  if (entry) {
    media.setTrack(entry.track);
    media.setPlaybackContext(entry.context);
  } else {
    status.playIndex = -1;
    status.position = 0;
    status.duration = 0;
  }
  setPlaying(false);
  setDuration(status.duration);
  setCurrentTime(status.position, { force: true });
  // 原生仍持有房间歌曲：停播并换回普通队列，之后点播放由原生重新解析
  void bridge.player
    .stop()
    .catch(() => {})
    .then(() =>
      entry
        ? mediaSessionManager.syncAndroidPlaybackContext()
        : mediaSessionManager.releaseTogetherRoomMode(),
    );
};

/**
 * 由原生播放房间歌曲：推房间队列后按索引起播，歌词、通知与听歌统计沿用原有链路。
 * @returns 是否已受理；失败时由调用方冷却重试
 */
const loadRoomTrack = async (
  track: Track,
  context: PlaybackContext,
  index: number,
  positionMs: number,
  playing: boolean,
): Promise<boolean> => {
  const status = useStatusStore();
  const media = useMediaStore();
  media.setTrack(track);
  media.setPlaybackContext(context);
  beginLyricLoad();
  status.trackLoading = true;
  status.position = 0;
  status.duration = track.duration ?? 0;
  setCurrentTime(0, { force: true });
  setDuration(track.duration ?? 0);
  setPlaying(false);
  // 换歌后 currentSource 仍是上一首的 URL 快照，必须清空：否则原生会把它当作新曲的已知地址
  status.currentSource = null;
  loadedKey = `${roomId}:${track.id}`;
  window.clearTimeout(loadTimeout);
  loadTimeout = window.setTimeout(() => {
    status.trackLoading = false;
  }, NATIVE_LOAD_TIMEOUT_MS);
  try {
    await waitForAndroidEmbeddedApi().catch(() => {});
    await mediaSessionManager.syncAndroidPlaybackContext();
    // 房间处于暂停时只装载不出声，避免先响一声再被下一轮快照暂停
    await bridge.android.playIndex(index, Math.round(positionMs), !playing);
    nativeFailed = false;
    return true;
  } catch (error) {
    console.warn("[together] 房间歌曲加载失败", error);
    status.trackLoading = false;
    return false;
  }
};

/** 房间与普通播放器共用本机跳转，远端校准不再次上报房间控制。 */
const seekLocally = async (posMs: number): Promise<void> => {
  markSeek(posMs);
  const result = await bridge.player.seek(posMs);
  if (!result.success) clearLocalSeek();
};

/** 合并迟到快照并复用原生加载链，歌词、通知和听歌时长随实际音频更新。 */
export const applyTogetherPlayback = (
  snapshot: TogetherSnapshot,
  onError?: (error: string) => void,
  localSeek = false,
  _seekEcho = false,
): void => {
  if (localSeek) {
    localSeekPending = true;
    localSeekSerial++;
    generation++;
  }
  if (onError) reportError = onError;
  setTogetherSession(snapshot);
  const nextIdentity = `${snapshot.roomId}:${snapshot.playbackOwned}:${snapshot.connected}:${snapshot.songId}:${snapshot.awaitingNext}`;
  if (nextIdentity !== identity) {
    generation++;
    identity = nextIdentity;
  }
  if (!snapshot.playbackOwned && queue.getTemporaryPlaybackState()) restoreRoomQueue();
  pending = snapshot;
  if (!applying) void drain();
};

const drain = async (): Promise<void> => {
  applying = true;
  try {
    while (pending) {
      const snapshot = pending;
      pending = null;
      const token = generation;
      const seekSerial = localSeekSerial;
      if (!snapshot.playbackOwned) {
        localSeekPending = false;
        clearLocalSeek();
        roomId = "";
        queueKey = "";
        // 连接过程的只读快照不取消预备状态；拥有的房间结束后才释放临时队列。
        if (queue.getTemporaryPlaybackState()) restoreRoomQueue();
        continue;
      }
      if (!snapshot.connected) {
        localSeekPending = false;
        clearLocalSeek();
        await bridge.player.pause();
        continue;
      }
      let forceReload = false;
      if (snapshot.roomId !== roomId) {
        roomId = snapshot.roomId;
        queueKey = "";
        // 接管房间时重新装载：房间只允许官方完整音源，不能沿用普通播放留下的缓存或插件地址
        forceReload = true;
      }
      const tracks: Track[] = snapshot.songs.map((song) => ({
        id: song.id,
        source: "netease",
        title: song.name,
        artists: [{ name: song.artists }],
        duration: song.durationMs,
        cover: song.cover,
      }));
      const context: PlaybackContext = {
        provider: "netease",
        originType: "page",
        originId: roomId,
        originName: "一起听歌",
      };
      const status = useStatusStore();
      const media = useMediaStore();
      const key = tracks.map((t) => t.id).join(",");
      if (key !== queueKey || !queue.getTemporaryPlaybackState()) {
        queue.setTemporaryQueue(tracks, context, {
          playIndex: status.playIndex,
          position: status.position,
          duration: status.duration,
          repeatMode: status.repeatMode,
          shuffleMode: status.shuffleMode,
          heartMode: status.heartMode,
          fmMode: status.fmMode,
        });
        queueKey = key;
      }
      status.fmMode = false;
      status.heartMode = false;
      status.shuffleMode = "off";
      status.repeatMode = snapshot.playMode === "SINGLE_LOOP" ? "one" : "list";
      const index = tracks.findIndex((t) => t.id === snapshot.songId);
      if (index < 0) {
        localSeekPending = false;
        continue;
      }
      status.playIndex = index;
      const track = tracks[index];
      if (snapshot.awaitingNext) {
        localSeekPending = false;
        clearLocalSeek();
        continue;
      }
      // 原生仍在装载上一条房间指令：等终局事件（trackChanged / error）后再评估，避免重复起播
      if (status.trackLoading) continue;
      let loaded = false;
      if (
        forceReload ||
        media.track?.source !== "netease" ||
        media.track.id !== track.id ||
        !status.currentSource ||
        nativeFailed ||
        ["idle", "stopped"].includes(status.state)
      ) {
        const failureKey = `${snapshot.roomId}:${track.id}`;
        if (failedKey === failureKey && Date.now() < retryAt) {
          reportError?.("room-audio-unavailable");
          continue;
        }
        const ok = await loadRoomTrack(
          track,
          context,
          index,
          snapshot.progressMs,
          snapshot.playing,
        );
        if (token !== generation) continue;
        if (!ok) {
          failedKey = failureKey;
          retryAt = Date.now() + LOAD_RETRY_MS;
          reportError?.("room-audio-unavailable");
          await bridge.player.pause();
          status.state = "paused";
          continue;
        }
        loaded = true;
        failedKey = "";
        reportError?.("");
      }
      // 新曲起播进度已随 playIndex 下发；同曲只在明显偏离时校准。
      if (
        localSeekPending ||
        (!loaded && Math.abs(getCurrentTime() - snapshot.progressMs) > 3000)
      ) {
        if (token !== generation) continue;
        await seekLocally(Math.round(snapshot.progressMs));
        if (seekSerial === localSeekSerial) localSeekPending = false;
      }
      if (token !== generation) continue;
      if (snapshot.playing && !status.isPlaying) await bridge.player.play();
      else if (!snapshot.playing && status.isPlaying) await bridge.player.pause();
    }
  } catch (error) {
    console.warn("[together] 播放同步失败", error);
  } finally {
    applying = false;
    if (pending) void drain();
  }
};

/** 销毁渲染层订阅时取消等待中的加载效果与 seek 保护，不替用户退出房间。 */
export const disposeTogetherPlayback = (): void => {
  generation++;
  pending = null;
  roomId = "";
  queueKey = "";
  identity = "";
  failedKey = "";
  retryAt = 0;
  reportError = undefined;
  localSeekPending = false;
  localSeekSerial++;
  nativeFailed = false;
  loadedKey = "";
  window.clearTimeout(loadTimeout);
  clearLocalSeek();
  restoreRoomQueue();
};
