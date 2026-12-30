import type {
  PlayerState,
  AudioDevice,
  RepeatMode,
  ShuffleMode,
  Track,
} from "@shared/types/player";
import type { Platform } from "@shared/types/platform";
import type { ContentScope } from "@/types/collection";
import type { SongListSortKey, SongListSortPreference } from "@/types/list";
import type { PersonalFmOptions } from "@/types/netease";
export type { RepeatMode, ShuffleMode } from "@shared/types/player";
export type { SortField, SortOrder } from "@/types/list";
import * as queue from "./queue";
import { isAndroid } from "@/services/bridge";

export const useStatusStore = defineStore(
  "status",
  () => {
    /** 播放状态 */
    const state = ref<PlayerState>("idle");
    /** 播放位置 */
    const position = ref(0);
    /** 播放时长 */
    const duration = ref(0);
    /** 音量 */
    const volume = ref(1);
    /** 当前音源 */
    const currentSource = ref<string | null>(null);
    /** 输出设备 */
    const outputDevices = ref<AudioDevice[]>([]);
    /** 歌曲加载 */
    const trackLoading = ref(false);
    /** 全屏播放器展开状态 */
    const isPlayerExpanded = ref(false);
    /** 外层播放队列 */
    const outerQueueOpen = ref(false);
    /** 播放器播放队列 */
    const fullQueueOpen = ref(false);
    /** 移动端独立播放队列浮层（不依赖全屏播放器） */
    const mobileQueueOpen = ref(false);
    /** 音量弹层展开状态 */
    const volumePopoverOpen = ref(false);
    /** 搜索弹窗状态 */
    const searchOpen = ref(false);
    /** 评论弹窗状态 */
    const commentsOpen = ref(false);
    /** 评论弹窗当前歌曲 */
    const commentsTrack = shallowRef<Track | null>(null);
    /** 全屏播放器是否展示歌词 */
    const showLyric = ref(true);
    /** 移动端全屏播放器当前页 */
    const mobileFullPlayerPage = ref<"info" | "lyric">("info");
    /** 当前播放索引 */
    const playIndex = ref(-1);
    /** 循环模式 */
    const repeatMode = ref<RepeatMode>("list");
    /** 随机模式 */
    const shuffleMode = ref<ShuffleMode>("off");
    /** 心动模式 */
    const heartMode = ref(false);
    /**
     * 心动模式建立时所对应的队列代际（queue.queueGeneration）。
     * 用于启动时校验：标记与队列仍然匹配才保留，否则视为脱节并清掉。
     */
    const heartModeGeneration = ref(0);
    /** 私人 FM 模式 */
    const fmMode = ref(false);
    /** 私人 FM 选项偏好 */
    const fmOptions = ref<PersonalFmOptions>({ mode: "DEFAULT" });
    /** 播放速度（0.5 ~ 2.0） */
    const speed = ref(1.0);
    /** 音调偏移（半音 -12 ~ 12） */
    const pitch = ref(0);
    /** 音调同步：true = 变速保音调（默认） */
    const pitchSync = ref(true);
    /**定时关闭 */
    const autoClose = reactive({
      enable: false,
      duration: 30, // 分钟
      endTime: 0, // Unix ms
      waitSongEnd: false,
      remainTime: 0, // 秒
    });
    /** AB 循环 */
    const abLoop = reactive({
      enable: false,
      pointA: null as number | null,
      pointB: null as number | null,
    });
    /** 清除当前曲目的循环区间。 */
    const resetABLoop = (): void => {
      abLoop.enable = false;
      abLoop.pointA = null;
      abLoop.pointB = null;
    };
    /** 当前曲目歌词偏移（ms，正值为歌词提前） */
    const lyricOffsetMs = ref(0);
    /** 搜索页选中的平台 */
    const searchPlatform = ref<Platform>("netease");
    /** 侧栏「我的歌单」当前展示来源（Android 端无本地库，默认在线） */
    const myPlaylistSource = ref<ContentScope>(isAndroid ? "online" : "local");
    /** 「我喜欢的音乐」页当前 tab（Android 端无本地库，默认在线） */
    const likedPageTab = ref<ContentScope>(isAndroid ? "online" : "local");
    /** 设置弹窗上次手动选择的大分类 */
    const settingsCategory = ref("");
    /** 各列表作用域的排序偏好，仅保存非默认项 */
    const sortPreferences = ref<Partial<Record<SongListSortKey, SongListSortPreference>>>({});

    /**
     * 读取指定作用域的排序偏好
     * @param key 列表排序作用域
     * @returns 排序偏好，未设置时为默认值
     */
    const getSortPreference = (key: SongListSortKey): SongListSortPreference =>
      sortPreferences.value[key] ?? { field: "none", order: "asc" };

    /**
     * 写入指定作用域的排序偏好；恢复默认时移除该作用域
     * @param key 列表排序作用域
     * @param preference 排序偏好
     */
    const setSortPreference = (key: SongListSortKey, preference: SongListSortPreference): void => {
      const current = sortPreferences.value[key];
      if (current?.field === preference.field && current.order === preference.order) return;
      const next = { ...sortPreferences.value };
      if (preference.field === "none" && preference.order === "asc") delete next[key];
      else next[key] = { ...preference };
      sortPreferences.value = next;
    };
    /** 是否正在播放 */
    const isPlaying = computed(() => state.value === "playing");
    /** 是否暂停 */
    const isPaused = computed(() => state.value === "paused");
    /** 是否加载中 */
    const isLoading = computed(() => trackLoading.value);
    /** 播放进度 */
    const progress = computed(() => (duration.value > 0 ? position.value / duration.value : 0));
    /**
     * 当前播放索引对应的 Track，从队列按 playIndex 实时读取
     * 与 media.track 的区别：playIndex 变化后立即更新，用于 player.ts 决定下一步该 load 哪首
     * media.track 在 load 成功后才更新，用于组件显示已加载完成的歌曲信息
     */
    const currentTrack = computed(() => queue.getTrack(playIndex.value));
    /** 当前队列项对应的播放来源上下文 */
    const currentPlaybackContext = computed(() => queue.getQueueItem(playIndex.value)?.context);

    /** 打开指定歌曲评论 */
    const showComments = (track: Track): void => {
      commentsTrack.value = track;
      commentsOpen.value = true;
    };

    return {
      state,
      position,
      duration,
      volume,
      currentSource,
      isPlaying,
      isPaused,
      isLoading,
      progress,
      trackLoading,
      isPlayerExpanded,
      outerQueueOpen,
      fullQueueOpen,
      mobileQueueOpen,
      volumePopoverOpen,
      searchOpen,
      commentsOpen,
      commentsTrack,
      showLyric,
      mobileFullPlayerPage,
      outputDevices,
      playIndex,
      repeatMode,
      shuffleMode,
      heartMode,
      heartModeGeneration,
      fmMode,
      fmOptions,
      speed,
      pitch,
      pitchSync,
      autoClose,
      abLoop,
      resetABLoop,
      lyricOffsetMs,
      searchPlatform,
      myPlaylistSource,
      likedPageTab,
      settingsCategory,
      sortPreferences,
      getSortPreference,
      setSortPreference,
      currentTrack,
      currentPlaybackContext,
      showComments,
    };
  },
  {
    persist: {
      storage: localStorage,
      serializer: {
        serialize: (state) => {
          // 一起听期间临时队列不落盘，持久化的索引与模式必须对应普通队列
          const backup = queue.getPersistentQueuePlaybackState();
          return JSON.stringify(
            Object.fromEntries(
              Object.entries(state).map(([key, value]) => [
                key,
                backup && key in backup ? backup[key as keyof typeof backup] : value,
              ]),
            ),
          );
        },
        deserialize: JSON.parse,
      },
      pick: [
        "playIndex",
        "repeatMode",
        "shuffleMode",
        "heartMode",
        "heartModeGeneration",
        "fmOptions",
        "volume",
        "position",
        "searchPlatform",
        "myPlaylistSource",
        "likedPageTab",
        "settingsCategory",
        "sortPreferences",
      ],
    },
  },
);
