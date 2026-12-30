import type { PlayerEvent } from "@shared/types/player";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useFavorite } from "@/composables/useFavorite";
import * as playback from "@/services/playback";
import * as autoClose from "@/services/autoClose";
import * as abLoop from "@/services/abLoop";
import * as cacheScheduler from "@/services/cacheScheduler";
import { isAndroidNative } from "@/services/bridge";
import * as playStats from "./stats";
import { ownsTogetherPlayback, notifyTogetherTrackEnded } from "@/services/togetherSession";
import {
  hasReachedSeekTarget,
  insertManyToQueue,
  isSeeking,
  markSeek,
  nextTrack,
  pause,
  play,
  playNow,
  prevTrack,
  recoverFromSourceFailure,
  refreshDevices,
  seek,
  setRepeatMode,
  setShuffleMode,
} from "./index";

/** 防止 ended 事件重入 */
let endedGuard = false;

/** 按当前播放模式结算并进入下一步 */
const finishCurrentTrack = async (): Promise<void> => {
  const status = useStatusStore();
  if (endedGuard) return;
  endedGuard = true;
  try {
    const stopByTimer = autoClose.onTrackEnded();
    // FM 模式跳过
    const repeatOne = status.repeatMode === "one" && !status.fmMode;
    // 结算播放统计
    playStats.onTrackEnded(repeatOne && !stopByTimer);
    // 定时关闭"等本曲结束"模式
    if (stopByTimer) return;
    // Android：自动续播由原生闭环（ended 到达即原生已放弃推进），不再触发切歌
    if (isAndroidNative) return;
    // 单曲循环：seek 回开头继续播放
    if (repeatOne) {
      await seek(0);
      await play();
    } else {
      await nextTrack();
    }
  } finally {
    endedGuard = false;
  }
};

/** 清空队列进入空停播态后，在下一首装载前忽略引擎/原生迟到的旧曲生命周期事件 */
const CLEARED_QUEUE_IGNORED_EVENTS = new Set<PlayerEvent["type"]>([
  "status",
  "position",
  "seek",
  "ended",
  "error",
  "sourceError",
  "audioFormatChanged",
]);

/**
 * 处理主进程推送的播放事件
 * @param event - 播放事件
 */
export const handleEvent = async (event: PlayerEvent): Promise<void> => {
  const status = useStatusStore();
  if (
    CLEARED_QUEUE_IGNORED_EVENTS.has(event.type) &&
    status.state === "stopped" &&
    !useMediaStore().track
  )
    return;
  switch (event.type) {
    case "status":
      // 切歌加载中不更新 UI，保持当前封面/进度/播放状态平滑过渡；
      // 播一半的缓冲态（loading）要透出，否则用户看到的是进度冻住而非转圈
      if (status.trackLoading) break;
      status.state = event.data.state;
      // seek 期间不从 status 事件更新 position，避免回跳；position 更新统一由 position 事件负责
      if (!isSeeking()) {
        status.position = playback.setCurrentTime(event.data.position);
      }
      status.duration = event.data.duration;
      status.volume = event.data.volume;
      if (event.data.speed != null) {
        status.speed = event.data.speed;
        playback.setSpeed(event.data.speed);
      }
      playback.setDuration(event.data.duration);
      playback.setPlaying(event.data.state === "playing");
      break;
    case "seek":
      markSeek(event.data.position);
      break;
    case "error": {
      // 播放中途（播放中 / 缓冲中）出错才算「放到一半停住」，起播阶段的终局失败不自动重试
      const wasActive = status.state === "playing" || status.state === "loading";
      // 原生播放终局失败（解析重试耗尽 / playIndex 越界）：复位加载态避免 UI 永久转圈
      status.trackLoading = false;
      status.state = "idle";
      // 房间歌曲不可播放时暂停并提示，不自动向对方切歌
      if (ownsTogetherPlayback()) {
        const { notifyTogetherAudioUnavailable } = await import("@/services/togetherPlayback");
        notifyTogetherAudioUnavailable();
        break;
      }
      // Android：播放中途的失效刷新与兜底切歌由原生闭环（error 到达即原生已放弃或处于非自救模式），
      // 这里只复位 UI 状态，与 ended 分支保持一致，避免 WebView 冻结或 idle 先到导致的漏恢复与竞态
      if (isAndroidNative) break;
      // 非 Android 端播放中途失效：自动重载当前曲一次，仍失败再跳下一首
      if (wasActive) void recoverFromSourceFailure();
      break;
    }
    case "position": {
      // 歌曲加载中不更新进度
      if (status.trackLoading) break;
      // seek 后丢弃旧位置，直到后端推送的位置到达 seek 目标附近
      if (!hasReachedSeekTarget(event.data.position)) break;
      const adjusted = playback.setCurrentTime(event.data.position, {
        force: event.data.authoritative,
      });
      status.position = adjusted;
      if (event.data.duration > 0) {
        status.duration = event.data.duration;
        playback.setDuration(event.data.duration);
      }
      // 歌词索引叠加用户设置的偏移；进度条仍走 adjusted 不受影响
      useMediaStore().updateLyricIndex(adjusted + status.lyricOffsetMs);
      // AB 循环：到达 B 点 seek 回 A
      abLoop.checkLoop(adjusted);
      // 推进延时缓存调度
      cacheScheduler.tick(adjusted);
      const track = useMediaStore().track;
      if (track?.cueEndMs != null && status.isPlaying && status.duration > 0) {
        if (adjusted >= status.duration - 250) await finishCurrentTrack();
      }
      break;
    }
    case "fftData":
      // Android 桥推送单声道数组 + 原生 lowFreq，复制到双声道以复用 PC 消费路径
      if (Array.isArray(event.data)) {
        playback.setFftFrame(event.data, event.data);
        playback.setLowFreq(event.lowFreq);
      } else {
        playback.setFftFrame(event.data.ldata, event.data.rdata);
        playback.setLowFreq(undefined);
      }
      break;
    case "audioFormatChanged": {
      const media = useMediaStore();
      const { quality, trackKey, playbackGeneration } = event.data;
      const hasGen = typeof playbackGeneration === "number" && Number.isFinite(playbackGeneration);
      const currentGen = media.playbackGeneration;
      if (hasGen && currentGen !== undefined && playbackGeneration < currentGen) break;
      const current = media.track;
      const currentKey = current ? `${current.source}:${current.id}` : null;
      if (current && (!trackKey || currentKey === trackKey)) {
        media.setDecodedQuality(quality, hasGen ? playbackGeneration : undefined);
      } else if (trackKey) {
        if (hasGen && currentGen !== undefined && playbackGeneration <= currentGen) break;
        media.setPendingDecodedQuality({
          trackKey,
          quality,
          playbackGeneration: hasGen ? playbackGeneration : undefined,
        });
      }
      break;
    }
    case "ended": {
      if (endedGuard) return;
      endedGuard = true;
      try {
        const stopByTimer = autoClose.onTrackEnded();
        // FM 模式跳过
        const repeatOne = status.repeatMode === "one" && !status.fmMode;
        // 结算播放统计
        playStats.onTrackEnded(repeatOne && !stopByTimer);
        // 定时关闭"等本曲结束"模式
        if (stopByTimer) break;

        // 一起听：播完由房间状态机决定下一首（房主优先、房员等待），本地不续播
        if (ownsTogetherPlayback()) {
          await notifyTogetherTrackEnded();
          break;
        }

        // Android：自动续播由原生闭环（ended 到达即原生已放弃推进），不再触发切歌
        if (isAndroidNative) break;

        // 单曲循环：seek 回开头继续播放
        if (repeatOne) {
          await seek(0);
          await play();
        } else {
          await nextTrack();
        }
      } finally {
        endedGuard = false;
      }
      break;
    }
    case "sourceError":
      // 音源失效（网络中断 / URL 过期）
      await recoverFromSourceFailure();
      break;
    case "play":
      await play();
      break;
    case "playTrack":
      await playNow(event.data.track);
      break;
    case "pause":
      await pause();
      break;
    case "next":
      await nextTrack();
      break;
    case "prev":
      await prevTrack();
      break;
    case "setShuffle":
      setShuffleMode(event.data.mode);
      break;
    case "setRepeat":
      setRepeatMode(event.data.mode);
      break;
    case "addToQueue":
      insertManyToQueue(event.data.tracks, event.data.position);
      break;
    case "toggleLike":
      await useFavorite().toggle(useMediaStore().track);
      break;
    case "deviceChanged": {
      refreshDevices();
      break;
    }
  }
};
