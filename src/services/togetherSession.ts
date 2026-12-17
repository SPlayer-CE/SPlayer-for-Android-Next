import type { Track } from "@shared/types/player";
import type {
  TogetherControl,
  TogetherPlaybackState,
  TogetherQueueEdit,
  TogetherResult,
  TogetherSnapshot,
} from "@shared/types/together";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";
import bridge from "@/services/bridge";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { getCurrentTime } from "@/services/playback";

let current: TogetherSnapshot | null = null;
let control: ((input: TogetherControl) => Promise<TogetherResult<TogetherSnapshot>>) | null = null;
let addTracks: ((tracks: readonly Track[]) => Promise<boolean>) | null = null;
let playTracks: ((tracks: readonly Track[], index: number) => Promise<boolean>) | null = null;
let editQueue: ((input: TogetherQueueEdit) => Promise<boolean>) | null = null;

export const setTogetherControlHandler = (handler: typeof control): void => {
  control = handler;
};
export const setTogetherAddHandler = (handler: typeof addTracks): void => {
  addTracks = handler;
};
export const setTogetherPlayHandler = (handler: typeof playTracks): void => {
  playTracks = handler;
};
export const setTogetherQueueHandler = (handler: typeof editQueue): void => {
  editQueue = handler;
};

export const clearTogetherSession = (): void => {
  current = null;
  control = null;
  addTracks = null;
  playTracks = null;
  editQueue = null;
};

export const setTogetherSession = (snapshot: TogetherSnapshot): void => {
  current = snapshot;
};

/** 本机是否已接管房间播放；接管期间所有播放入口改走房间指令。 */
export const ownsTogetherPlayback = (): boolean => current?.playbackOwned === true;

export const getTogetherSession = (): TogetherSnapshot | null => current;

/** 读取本机实际播放状态，供心跳与续播判定使用。 */
export const readTogetherPlayback = (finished = false): TogetherPlaybackState => {
  const status = useStatusStore();
  const track = useMediaStore().track;
  const state = status.state;
  return {
    songId: track?.source === "netease" && !track.cloud ? track.id : "",
    playing: state === "playing",
    progressMs: Math.max(0, Math.round(getCurrentTime())),
    // 加载中或停止时旧歌曲标签仍可能存在，不能把残留进度当作房间播放状态
    ready: (state === "playing" || state === "paused") && !status.trackLoading,
    finished,
  };
};

/** 不通过用户控制队列；内嵌 API 在已有轮询中核对结束事件并处理房员接续。 */
export const notifyTogetherTrackEnded = async (): Promise<void> => {
  if (!ownsTogetherPlayback() || !current?.songId) return;
  await bridge.together.call("ended", {
    roomId: current.roomId,
    songId: current.songId,
    commandSeq: current.commandSeq || 0,
    playback: readTogetherPlayback(true),
  });
};

/** 队列面板改动走房间版本协议，不能直接覆盖本地临时队列。 */
export const editTogetherQueue = async (input: TogetherQueueEdit): Promise<void> => {
  if (ownsTogetherPlayback() && editQueue) await editQueue(input);
};

/** 播放全部保留歌单顺序；不能静默把首曲从其他平台换成 NCM 推荐。 */
export const playTogetherTracks = async (tracks: readonly Track[], index = 0): Promise<void> => {
  if (!tracks.length || !ownsTogetherPlayback()) return;
  const target = tracks[Math.max(0, Math.min(index, tracks.length - 1))];
  if (target.source !== "netease" || target.cloud) {
    toast.error(i18n.global.t("together.errors.room-songs-only"));
    return;
  }
  const songs = tracks.filter((track) => track.source === "netease" && !track.cloud);
  if (playTracks) await playTracks(songs, songs.indexOf(target));
};

export const playTogetherTrack = async (track: Track): Promise<void> => {
  if (track.source !== "netease" || track.cloud) {
    toast.error(i18n.global.t("together.errors.room-songs-only"));
    return;
  }
  await playTogetherTracks([track]);
};

/** 原生队列插入入口在一起听期间改为增量加歌，不改写临时队列或触发播放。 */
export const addTogetherTracks = async (tracks: readonly Track[]): Promise<boolean> => {
  if (!ownsTogetherPlayback()) return false;
  if (!addTracks) {
    toast.error(i18n.global.t("together.useRoomAdd"));
    return false;
  }
  return addTracks(tracks);
};

/** 用户播放操作走房间指令；远端指令直接应用到本机播放器，不经过此入口。 */
export const controlTogetherPlayback = async (input: TogetherControl): Promise<void> => {
  const result = control
    ? await control(input)
    : await bridge.together.call<TogetherSnapshot>("control", { ...input });
  if (!result.ok) toast.error(i18n.global.t(`together.errors.${result.error}`, result.error));
};
