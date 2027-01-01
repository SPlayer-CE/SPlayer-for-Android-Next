import type { RepeatMode } from "@/stores/status";
import type { Track } from "@shared/types/player";
import { watch } from "vue";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";
import { useUserStore } from "@/stores/user";
import { usePluginsStore } from "@/stores/plugins";
import { useHistoryStore } from "@/stores/history";
import * as queueStore from "@/stores/queue";
import * as lyricLoader from "@/services/lyric/loader";
import { songsByIds } from "@/apis/song/netease";
import * as fm from "./fm";
import { EMBEDDED_API_ORIGIN } from "@/utils/embeddedApi";
import bridge, { isAndroidNative } from "@/services/bridge";
import { isLanSyncReceiver } from "@/composables/useLanSyncRole";
import { isApplyingRemoteState } from "@/composables/lanSyncRemote";
import { ownsTogetherPlayback } from "@/services/togetherSession";

/** 平台 → 插件源名（对齐 audioSource.PLATFORM_TO_PLUGIN_SOURCE） */
const PLUGIN_SOURCE_BY_PLATFORM: Record<string, string> = {
  netease: "wy",
  qqmusic: "tx",
  kugou: "kg",
};

/** 计算各插件源的可用插件 ID 候选（enabled + ready + 支持 musicUrl），推给原生解析器 */
const buildPluginSourceCandidates = (): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  const plugins = usePluginsStore().list;
  for (const pluginSource of Object.values(PLUGIN_SOURCE_BY_PLATFORM)) {
    const ids = plugins
      .filter(
        (info) =>
          info.enabled &&
          info.status.state === "ready" &&
          info.status.sources[pluginSource]?.actions.includes("musicUrl"),
      )
      .map((info) => info.manifest.id);
    if (ids.length > 0) out[pluginSource] = ids;
  }
  return out;
};

/** 队列变更推送防抖间隔：删/移/洗牌等高频编辑合并为一次全量推送 */
const QUEUE_PUSH_DEBOUNCE_MS = 400;

/** 队列变更推送防抖定时器句柄 */
let queuePushTimer: number | undefined;

/**
 * Android 原生 MediaSession 自定义动作事件
 * Java 端通过 Capacitor emitCustomAction("customAction", ...) 推送
 */
export interface AndroidNativeCustomActionEvent {
  action:
    | "next"
    | "previous"
    | "play"
    | "pause"
    | "seek"
    | "favorite"
    | "desktopLyric"
    | "desktopLyricReady"
    | "collapse"
    | "autoNext"
    | "trackChanged"
    | "trackPlayed";
  songId?: number;
  liked?: boolean;
  desktopLyricEnabled?: boolean;
  collapsed?: boolean;
  success?: boolean;
  message?: string;
  /** 房间模式下的系统进度跳转（毫秒） */
  positionMs?: number;
  playListIndex?: number;
  source?: "auto" | "next" | "previous" | "index" | "fm";
  /** trackChanged 为预载（只装载未发声）：不计入播放历史 */
  preload?: boolean;
  url?: string;
  title?: string;
  artist?: string;
  album?: string;
  coverUrl?: string;
  durationMs?: number;
  /** 原生播放代次（切歌或重载递增），用于拦截滞后的解码音质事件 */
  playbackGeneration?: number;
}

/** 队列中单首曲目的原生 payload */
interface AndroidNativeQueueTrack {
  track: Track;
  source: Track["source"];
  sourceId: string;
  path?: string;
  serverId?: string;
  originalId?: string;
  liked: boolean;
  url: string | null;
  playListIndex: number;
  skipSong: boolean;
}

/** 全量队列推送 payload */
interface AndroidNativeQueueContextPayload {
  liked: boolean;
  canSkipPrevious: boolean;
  personalFmMode: boolean;
  controllerEnabled: boolean;
  desktopLyricButtonEnabled: boolean;
  desktopLyricEnabled: boolean;
  repeatMode: RepeatMode;
  /** 一起听房间模式：续播与播放控制交由房间状态机 */
  togetherRoomMode: boolean;
  tracks: AndroidNativeQueueTrack[];
  currentIndex: number;
  fmRecentSongIds?: number[];
}

/** 将 Track.id（string）解析为 number，供原生事件比对 */
const toNativeSongId = (id: string | undefined): number => {
  if (!id) return 0;
  // netease 等平台 id 为纯数字
  const num = Number(id);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
};

/**
 * 前端媒体会话管理器
 *
 * 适配当前项目架构（函数式 player API + queue store），
 * 负责：
 * - 注册原生 customAction 事件监听（耳机/通知栏/锁屏按钮）
 * - 切歌时推送前端 Track 快照到 Kotlin MediaSession 服务
 * - 推送全量播放队列到 Kotlin 端（原生队列权威，WebView 冻结时仍可自治切歌）
 * - 同步 API 上下文（基址/Cookie/音质/缓存/插件源）到 Kotlin 端
 */
class MediaSessionManager {
  private customActionUnsubscribe: (() => void) | null = null;
  private likedWatchStop: (() => void) | null = null;
  private queueWatchStop: (() => void) | null = null;
  private notificationPrefsWatchStop: (() => void) | null = null;
  private playbackPrefsWatchStop: (() => void) | null = null;
  private noisyPauseWatchStop: (() => void) | null = null;
  private mixWithOthersWatchStop: (() => void) | null = null;
  private playerModulePromise: Promise<typeof import("@/core/player")> | null = null;
  /** 同曲重载（切音质等）待确认曲目键：收到对应 trackChanged 时跳过重复历史记录与歌词重载 */
  private pendingReloadTrackKey: string | null = null;

  /** 标记下一次原生 trackChanged 为同曲重载 */
  public markPendingReloadTrack(track: Pick<Track, "source" | "id">): void {
    this.pendingReloadTrackKey = `${track.source}:${track.id}`;
  }

  /** 清空同曲重载标记 */
  public clearPendingReloadTrack(): void {
    this.pendingReloadTrackKey = null;
  }

  /** 消费同曲重载标记；命中同一曲目返回 true，其他情况一律清空并返回 false */
  private consumePendingReloadTrack(track: Pick<Track, "source" | "id">): boolean {
    const matched = this.pendingReloadTrackKey === `${track.source}:${track.id}`;
    this.pendingReloadTrackKey = null;
    return matched;
  }

  /** 懒加载并缓存 player 模块，仅对需要调 player 的控制动作使用，避免阻塞 trackChanged 同步派发 */
  private getPlayerModule(): Promise<typeof import("@/core/player")> {
    if (!this.playerModulePromise) {
      this.playerModulePromise = import("@/core/player");
    }
    return this.playerModulePromise;
  }

  /** 初始化媒体会话：注册 customAction 监听 + 队列变更自动推送 + 同步 API 上下文 */
  public init(): void {
    if (!isAndroidNative) return;

    // 注册原生 customAction 事件监听
    if (this.customActionUnsubscribe) {
      this.customActionUnsubscribe();
      this.customActionUnsubscribe = null;
    }
    this.customActionUnsubscribe = bridge.android.onCustomAction((data) => {
      this.handleCustomAction(data as AndroidNativeCustomActionEvent);
    });

    // 队列内容变更（删/移/洗牌/清空等）防抖重推原生队列；索引推进由原生 trackChanged 自洽
    if (!this.queueWatchStop) {
      this.queueWatchStop = watch(
        () => queueStore.queue.value,
        () => this.scheduleQueuePush(),
      );
    }

    // 账号列表可能晚于切歌恢复；当前曲目红心变化、列表首次就绪或登出时同步通知栏与队列快照
    if (!this.likedWatchStop) {
      const user = useUserStore();
      this.likedWatchStop = watch(
        () => [user.likedSongIdsReady, user.likedSongIds] as const,
        ([ready, ids], [prevReady, prevIds]) => {
          const track = useMediaStore().track;
          const isNeteaseTrack = track?.source === "netease";
          const nextLiked = isNeteaseTrack ? ids.has(track.id) : false;
          const prevLiked = isNeteaseTrack ? prevIds.has(track.id) : false;
          const readyChanged = ready !== prevReady;

          if (isNeteaseTrack && (nextLiked !== prevLiked || (ready && !prevReady))) {
            void this.updateMetadata();
          }
          if (readyChanged) {
            this.scheduleQueuePush();
          }
        },
      );
    }

    // 通知偏好切换即时下发原生；初始也推送一次，确保持久化的开关在冷启动即生效
    if (!this.notificationPrefsWatchStop) {
      const settings = useSettingsStore();
      this.notificationPrefsWatchStop = watch(
        () => [
          settings.androidMediaControllerEnabled,
          settings.androidMediaControllerDesktopLyricEnabled,
          settings.androidCarBluetoothLyricsEnabled,
        ],
        () => void this.syncNotificationPrefs(),
        { immediate: true },
      );
    }

    // 在线音质/试听/歌曲缓存开关变更后即时同步原生，避免设置页改音质后队列仍沿用旧档位
    if (!this.playbackPrefsWatchStop) {
      const settings = useSettingsStore();
      this.playbackPrefsWatchStop = watch(
        () =>
          [
            settings.player.songLevel,
            settings.player.allowTrialPlay,
            settings.system.cache?.songCache?.enabled,
          ] as const,
        ([nextLevel], prev) => {
          if (prev && nextLevel !== prev[0]) {
            useStatusStore().currentSource = null;
          }
          void this.syncAndroidApiContext(false);
        },
      );
    }

    // 拔耳机/断蓝牙暂停开关变更后即时下发原生，冷启动也同步一次，确保 AUDIO_BECOMING_NOISY 生效
    if (!this.noisyPauseWatchStop) {
      const settings = useSettingsStore();
      this.noisyPauseWatchStop = watch(
        () => settings.player.pauseOnDeviceSwitch,
        (enabled) => void bridge.player?.setPauseOnDeviceSwitch?.(enabled),
        { immediate: true },
      );
    }

    // 允许与其他应用混播开关变更即时下发原生音频焦点策略，冷启动也同步一次
    if (!this.mixWithOthersWatchStop) {
      const settings = useSettingsStore();
      this.mixWithOthersWatchStop = watch(
        () => settings.androidAllowMixWithOthers,
        (allow) => {
          void bridge.android?.setAllowMixWithOthers?.(allow === true)?.catch((error) => {
            console.warn("[MediaSession] sync allowMixWithOthers failed:", error);
          });
        },
        { immediate: true },
      );
    }

    // 同步 API 上下文
    void this.syncAndroidApiContext();
  }

  /** 清理事件订阅 */
  public dispose(): void {
    if (this.customActionUnsubscribe) {
      this.customActionUnsubscribe();
      this.customActionUnsubscribe = null;
    }
    this.likedWatchStop?.();
    this.likedWatchStop = null;
    if (this.queueWatchStop) {
      this.queueWatchStop();
      this.queueWatchStop = null;
    }
    if (this.notificationPrefsWatchStop) {
      this.notificationPrefsWatchStop();
      this.notificationPrefsWatchStop = null;
    }
    if (this.playbackPrefsWatchStop) {
      this.playbackPrefsWatchStop();
      this.playbackPrefsWatchStop = null;
    }
    if (this.noisyPauseWatchStop) {
      this.noisyPauseWatchStop();
      this.noisyPauseWatchStop = null;
    }
    if (this.mixWithOthersWatchStop) {
      this.mixWithOthersWatchStop();
      this.mixWithOthersWatchStop = null;
    }
    this.pendingReloadTrackKey = null;
    if (queuePushTimer !== undefined) {
      window.clearTimeout(queuePushTimer);
      queuePushTimer = undefined;
    }
  }

  /** 同步通知栏/车机歌词开关到原生端 */
  private async syncNotificationPrefs(): Promise<void> {
    if (!isAndroidNative) return;
    const settings = useSettingsStore();
    try {
      await bridge.android.updateNotificationPrefs({
        controllerEnabled: settings.androidMediaControllerEnabled,
        desktopLyricButtonEnabled: settings.androidMediaControllerDesktopLyricEnabled,
        carBluetoothLyricsEnabled: settings.androidCarBluetoothLyricsEnabled,
      });
    } catch (error) {
      console.warn("[MediaSession] sync notification prefs failed:", error);
    }
  }

  /** 队列变更推送防抖句柄 */
  private scheduleQueuePush(): void {
    if (queuePushTimer !== undefined) window.clearTimeout(queuePushTimer);
    queuePushTimer = window.setTimeout(() => {
      queuePushTimer = undefined;
      void this.syncAndroidPlaybackContext();
    }, QUEUE_PUSH_DEBOUNCE_MS);
  }

  /** 清空队列时取消待触发的防抖推送，避免回填已清空的原生队列 */
  public cancelPendingQueuePush(): void {
    if (queuePushTimer !== undefined) {
      window.clearTimeout(queuePushTimer);
      queuePushTimer = undefined;
    }
  }

  /** 处理原生 customAction 事件（trackChanged 同步派发，避免与 audioFormatChanged 异步交错） */
  private handleCustomAction = (event: AndroidNativeCustomActionEvent): void => {
    switch (event.action) {
      case "next":
        void this.getPlayerModule().then((player) => player.nextTrack());
        break;
      case "previous":
        void this.getPlayerModule().then((player) => player.prevTrack());
        break;
      case "play":
        void this.getPlayerModule().then((player) => player.play());
        break;
      case "pause":
        void this.getPlayerModule().then((player) => player.pause());
        break;
      case "seek":
        // 房间模式下系统媒体控件的进度跳转：先同步房间，再由房间指令回到本机
        if (typeof event.positionMs === "number") {
          const positionMs = event.positionMs;
          void this.getPlayerModule().then((player) => player.seek(positionMs));
        }
        break;
      case "trackChanged":
        if (typeof event.playListIndex === "number" && event.playListIndex >= 0) {
          void this.applyNativeTrackChanged(
            event.playListIndex,
            event.liked,
            event.source,
            event.url,
            event.preload === true,
            event.playbackGeneration,
          );
        } else if (useStatusStore().fmMode && typeof event.songId === "number") {
          void this.applyNativeFmTrackChanged(event);
        }
        break;
      case "trackPlayed": {
        // 预载曲目首次出声：预载时的 trackChanged 未计历史，在此补记
        const track = useMediaStore().track;
        if (track && event.songId === toNativeSongId(track.id)) {
          void useHistoryStore().record(track);
        }
        break;
      }
      case "favorite":
        // 收藏动作由原生端自行处理 API 调用，这里仅同步 UI 状态
        if (event.success && typeof event.songId === "number" && typeof event.liked === "boolean") {
          // 同步 likedSongIds
          const userStore = useUserStore();
          const track = useMediaStore().track;
          if (track?.source === "netease" && toNativeSongId(track.id) === event.songId) {
            userStore.syncLikedSongFromNative(track.id, event.liked);
          }
        }
        break;
      case "desktopLyric":
        // 桌面歌词切换由原生端处理，前端无需额外操作
        break;
    }
  };

  /**
   * 同步 API 上下文到原生端
   * Kotlin 端带 lastKey 去重，避免切歌瞬间重复应用相同上下文
   *
   * 注意：apiBaseUrl 必须带 /api/netease 前缀，因为 Node.js 后端的网易云 API 路由是
   * /api/netease/*，Java 端的 PlaybackUrlResolver 会直接拼接 /song/url/v1 等路径。
   * songLevel 传项目内部档位，由 Kotlin 端转换为网易云 API level。
   */
  public async syncAndroidApiContext(force = false): Promise<void> {
    if (!isAndroidNative) return;

    const settings = useSettingsStore();
    const userStore = useUserStore();
    const cookie = userStore.cookie || "";
    const rawLevel = settings.player.songLevel || "hq";
    const apiBaseUrl = `${EMBEDDED_API_ORIGIN}/api/netease`;
    // 房间只使用官方完整音源：不走插件兜底、歌曲缓存与试听片段
    const together = ownsTogetherPlayback();

    try {
      await bridge.android.syncApiContext({
        apiBaseUrl,
        cookie,
        songLevel: rawLevel,
        playSongDemo: !together && settings.player.allowTrialPlay === true,
        songCacheEnabled: !together && settings.system.cache?.songCache?.enabled === true,
        pluginSources: together ? {} : buildPluginSourceCandidates(),
        force,
      });
    } catch (error) {
      console.warn("[MediaSession] sync Android API context failed:", error);
    }
  }

  /** 用户登录登出 / 切换音质后调用，强制下次同步 */
  public invalidateSyncedApiContext(): void {
    void this.syncAndroidApiContext(true);
  }

  /** 切歌时推送元数据到原生 MediaSession */
  public async updateMetadata(nativeLiked = false): Promise<void> {
    if (!isAndroidNative) return;

    const media = useMediaStore();
    const track = media.track;
    if (!track) return;
    const generation = media.playbackGeneration;

    try {
      await this.syncAndroidApiContext();

      if (media.track !== track) return;
      if (!Object.is(media.playbackGeneration, generation)) return;
      const userStore = useUserStore();
      // 切歌事件仅携带原生队列快照，仅已登录且账号列表恢复前用它维持通知栏显示。
      const liked =
        track.source === "netease" &&
        (userStore.likedSongIds.has(track.id) ||
          (Boolean(userStore.profile) && !userStore.likedSongIdsReady && nativeLiked));
      const payload: Record<string, unknown> =
        typeof generation === "number" && Number.isFinite(generation) && generation > 0
          ? { track, liked, playbackGeneration: generation }
          : { track, liked };
      await bridge.android.updateMetadata(payload);
    } catch (error) {
      console.warn("[MediaSession] update metadata failed:", error);
    }
  }

  /**
   * 推送全量播放队列上下文到原生端（原生队列权威）
   * WebView 冻结时原生凭全量队列自治完成 ENDED/NEXT/PREVIOUS/FM 续池
   */
  public async syncAndroidPlaybackContext(): Promise<void> {
    if (!isAndroidNative) return;

    const status = useStatusStore();
    const settings = useSettingsStore();
    const userStore = useUserStore();
    const media = useMediaStore();

    const track = media.track;
    if (!track) return;

    const queueResult = this.buildAndroidQueueTracks();
    if (!queueResult) return;

    const generation = queueStore.queueGeneration.value;
    try {
      await this.syncAndroidApiContext();
      const isLiked = track.source === "netease" && userStore.likedSongIds.has(track.id);
      const payload: AndroidNativeQueueContextPayload = {
        liked: isLiked,
        canSkipPrevious: !status.fmMode,
        personalFmMode: status.fmMode,
        controllerEnabled: settings.androidMediaControllerEnabled,
        desktopLyricButtonEnabled: settings.androidMediaControllerDesktopLyricEnabled,
        desktopLyricEnabled: false,
        // 房间模式：播完不自治切歌，播放控制一律上送房间
        togetherRoomMode: ownsTogetherPlayback(),
        ...queueResult,
      };
      // await 期间队列已清空或切换时丢弃陈旧快照，防止覆盖后续 cleanup / 新队列；
      // 按 id+source 稳定身份比较，避免同曲 patchCover 替换对象引用误跳过队列同步
      if (
        queueStore.queueGeneration.value !== generation ||
        !media.track ||
        media.track.id !== track.id ||
        media.track.source !== track.source
      ) {
        return;
      }
      await Promise.all([
        bridge.android.updateQueueContext(payload as unknown as Record<string, unknown>),
        this.syncNotificationPrefs(),
        bridge.android.setAllowMixWithOthers(settings.androidAllowMixWithOthers),
      ]);
    } catch (error) {
      console.warn("[MediaSession] sync playback context failed:", error);
    }
  }

  /**
   * 解除原生房间模式。
   * 一起听结束后若没有可恢复的普通曲目，常规队列推送会因缺少当前曲目而跳过，这里单独兜底。
   */
  public async releaseTogetherRoomMode(): Promise<void> {
    if (!isAndroidNative) return;
    const status = useStatusStore();
    const settings = useSettingsStore();
    const payload: AndroidNativeQueueContextPayload = {
      liked: false,
      canSkipPrevious: true,
      personalFmMode: false,
      controllerEnabled: settings.androidMediaControllerEnabled,
      desktopLyricButtonEnabled: settings.androidMediaControllerDesktopLyricEnabled,
      desktopLyricEnabled: false,
      togetherRoomMode: false,
      tracks: [],
      currentIndex: -1,
      repeatMode: status.repeatMode,
    };
    try {
      await this.syncAndroidApiContext();
      await bridge.android.updateQueueContext(payload as unknown as Record<string, unknown>);
    } catch (error) {
      console.warn("[MediaSession] release together room mode failed:", error);
    }
  }

  /** 构建全量队列 payload（FM 模式推 FM 池，当前曲恒在队头） */
  private buildAndroidQueueTracks(): {
    tracks: AndroidNativeQueueTrack[];
    currentIndex: number;
    repeatMode: RepeatMode;
    fmRecentSongIds?: number[];
  } | null {
    const status = useStatusStore();
    const userStore = useUserStore();
    const playIndex = status.playIndex;
    const currentSource = status.currentSource;
    const fmMode = status.fmMode;
    const list = fmMode ? fm.snapshot() : queueStore.queue.value;

    const empty = {
      tracks: [] as AndroidNativeQueueTrack[],
      currentIndex: -1,
      repeatMode: status.repeatMode,
    };

    // FM 模式当前曲恒为池头（索引 0），playIndex 是普通队列的陈旧值，两个越界判断都必须跳过
    if (list.length === 0 || (!fmMode && (playIndex < 0 || playIndex >= list.length))) {
      return empty;
    }

    const tracks: AndroidNativeQueueTrack[] = [];
    // FM 模式当前曲即池头（索引恒 0）；普通队列用 playIndex
    let currentIndex = -1;

    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t) continue;
      const isCurrent = fmMode ? i === 0 : i === playIndex;
      const isLiked = t.source === "netease" && userStore.likedSongIds.has(t.id);
      const knownUrl =
        isCurrent && currentSource ? currentSource : t.source === "local" ? t.path : null;

      tracks.push({
        track: t,
        source: t.source,
        sourceId: t.id,
        path: t.path,
        serverId: t.serverId,
        originalId: t.originalId,
        liked: isLiked,
        url: knownUrl ?? null,
        // FM 曲目不映射队列索引（trackChanged 以 playListIndex<0 + fmMode 识别 FM 分支）
        playListIndex: fmMode ? -1 : i,
        skipSong: false,
      });

      if (isCurrent) {
        currentIndex = tracks.length - 1;
      }
    }

    const result: {
      tracks: AndroidNativeQueueTrack[];
      currentIndex: number;
      repeatMode: RepeatMode;
      fmRecentSongIds?: number[];
    } = {
      tracks,
      currentIndex,
      repeatMode: status.repeatMode,
    };
    if (fmMode) {
      result.fmRecentSongIds = fm
        .recentPlayedIds()
        .map(toNativeSongId)
        .filter((id) => id > 0);
    }
    return result;
  }

  /**
   * Java 端 emit trackChanged 时调用：同步 statusStore.playIndex
   * 覆盖 ENDED / 用户 NEXT / 用户 PREVIOUS 三种来源
   *
   * <p>注意：Java 自治切歌不走前端 loadTrack，因此需在此处显式重置歌词状态并重新加载，
   * 否则 UI 会残留上一首歌词（对齐 PC 端 index.ts loadTrack 的 beginLoad + loadForTrack 流程）。
   * <p>原生索引已自洽，此处不再重推队列上下文（全量推送代价高且无必要）。
   * @param preload 该次 trackChanged 为预载（冷启动恢复且未开自动播放），曲目未真正播放，不计入播放历史
   */
  public async applyNativeTrackChanged(
    playListIndex: number,
    liked?: boolean,
    _source?: "auto" | "next" | "previous" | "index" | "fm",
    sourceUrl?: string,
    preload = false,
    playbackGeneration?: number,
  ): Promise<void> {
    if (!isAndroidNative) return;
    // 接收端禁止原生自治切歌：从设备只跟随主机广播的曲目，否则会与主机产生双跳
    if (isLanSyncReceiver() && !isApplyingRemoteState()) return;

    const status = useStatusStore();
    const media = useMediaStore();
    if (
      typeof playbackGeneration === "number" &&
      Number.isFinite(playbackGeneration) &&
      media.playbackGeneration !== undefined &&
      playbackGeneration < media.playbackGeneration
    ) {
      return;
    }

    const list = queueStore.queue.value;

    if (playListIndex < 0 || playListIndex >= list.length) {
      console.warn("[MediaSession] applyNativeTrackChanged: playListIndex 越界", { playListIndex });
      // 终局无曲可跟：原生不会再发事件，这里复位否则前端永久转圈
      this.clearPendingReloadTrack();
      status.trackLoading = false;
      return;
    }

    const nextTrack = list[playListIndex];
    if (!nextTrack) {
      this.clearPendingReloadTrack();
      status.trackLoading = false;
      return;
    }

    const isSameTrackReload = this.consumePendingReloadTrack(nextTrack);

    // 同步 playIndex
    status.playIndex = playListIndex;
    if (sourceUrl) status.currentSource = sourceUrl;
    status.trackLoading = false;

    // 更新 UI：设置 track 并刷新元数据（消费先到的 pendingDecodedQuality，否则由 audioFormatChanged 回填）
    media.setTrack(nextTrack, { playbackGeneration });
    // Android 分支不经 loadTrack 的历史记录点，这里补记播放历史（对齐桌面行为）；
    // 预载只装载未发声、同曲重载音质也不重复记历史与重载歌词
    if (!preload && !isSameTrackReload) void useHistoryStore().record(nextTrack);
    // 切歌时重置歌词状态并重新加载，避免残留上一首歌词
    if (!isSameTrackReload) {
      lyricLoader.beginLoad();
      void lyricLoader.loadForTrack(null);
    }
    await this.updateMetadata(liked);
  }

  /**
   * Java 端 FM 切歌的 trackChanged 同步：对齐 JS FM 池到原生已播曲目，
   * 池中不含该曲（原生后台自拉批次）时按 songId 拉详情兜底。
   */
  public async applyNativeFmTrackChanged(event: AndroidNativeCustomActionEvent): Promise<void> {
    if (!isAndroidNative) return;
    if (isLanSyncReceiver() && !isApplyingRemoteState()) return;

    const status = useStatusStore();
    const media = useMediaStore();
    const generation = queueStore.queueGeneration.value;

    const aligned = await fm.skipTo(event.songId!).catch(() => null);
    if (queueStore.queueGeneration.value !== generation || !status.fmMode) return;
    let track = aligned ?? null;
    if (!track || track.id !== String(event.songId)) {
      try {
        const [detail] = await songsByIds([event.songId!]);
        track = detail ?? null;
      } catch (error) {
        console.warn("[MediaSession] fetch fm track detail failed:", error);
      }
    }
    if (queueStore.queueGeneration.value !== generation || !status.fmMode) return;

    if (
      typeof event.playbackGeneration === "number" &&
      Number.isFinite(event.playbackGeneration) &&
      media.playbackGeneration !== undefined &&
      event.playbackGeneration < media.playbackGeneration
    ) {
      return;
    }

    if (event.url) status.currentSource = event.url;
    status.trackLoading = false;

    if (!track) {
      // 详情兜底也失败：用事件内嵌的最小元数据保证 UI 不空白
      if (event.title) {
        const fallback: Track = {
          id: String(event.songId),
          source: "netease",
          title: event.title,
          artists: (event.artist ?? "").split("/").map((name) => ({ id: name, name })),
          album: event.album ? { id: "", name: event.album, cover: event.coverUrl } : undefined,
          cover: event.coverUrl,
          duration: event.durationMs ?? 0,
        };
        const isSameTrackReload = this.consumePendingReloadTrack(fallback);
        media.setTrack(fallback, { playbackGeneration: event.playbackGeneration });
        if (!isSameTrackReload && event.preload !== true) void useHistoryStore().record(fallback);
        await this.updateMetadata(event.liked);
      }
      return;
    }

    const isSameTrackReload = this.consumePendingReloadTrack(track);
    media.setTrack(track, { playbackGeneration: event.playbackGeneration });
    // Android 分支不经 loadTrack 的历史记录点，这里补记播放历史（对齐桌面行为）
    if (!isSameTrackReload && event.preload !== true) void useHistoryStore().record(track);
    if (!isSameTrackReload) {
      lyricLoader.beginLoad();
      void lyricLoader.loadForTrack(null);
    }
    await this.updateMetadata(event.liked);
  }

  /** 推送播放进度到原生端（JS 驱动播放时） */
  public updateState(_duration: number, _position: number): void {
    if (!isAndroidNative) return;
    // 原生 ExoPlayer 会自动更新 MediaSession 位置，无需通过 syncRemoteState 覆盖
    // 当前项目始终使用原生引擎，这里 no-op
  }

  /** 推送播放/暂停状态（原生 ExoPlayer 自动同步，no-op） */
  public updatePlaybackStatus(_isPlaying: boolean): void {
    // 原生 ExoPlayer 会自动同步 MediaSession 播放状态，无需手动推送
  }

  /** 推送播放速率 */
  public updatePlaybackRate(_rate: number): void {
    // 原生 ExoPlayer 会自动同步，无需手动推送
  }

  /** 推送音量 */
  public updateVolume(_volume: number): void {
    // 原生 ExoPlayer 会自动同步，无需手动推送
  }
}

export const mediaSessionManager = new MediaSessionManager();
