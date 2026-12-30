import type {
  AudioQuality,
  MediaInfo,
  PlaybackContext,
  Track,
  TrackDetail,
} from "@shared/types/player";
import type { LyricData, LyricFormat, LyricInput, LyricLine } from "@shared/types/lyrics";
import { findLyricIndex } from "@shared/utils/lyric";
import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";
import { watchLyricPreference } from "@/services/lyric/loader";
import {
  applyLyricLanguages,
  applyTimestampOffset,
  extractLyricAuthors,
  normalizeLyricLines,
  parseLyric,
} from "lyric-kit";
import { applyLyricExclude } from "@/utils/lyric/lyricStripper";
import { applyProfanityUncensor } from "@/utils/preset/profanity";
import { applyLyricCjkTransform } from "@/utils/lyric/cjkTransform";
import { isAndroid, pushDynamicIslandData, pushDynamicIslandSongInfo } from "@/services/bridge";

export interface PendingDecodedQuality {
  trackKey: string;
  quality: AudioQuality;
  playbackGeneration?: number;
}

export interface SetTrackOptions {
  detail?: TrackDetail;
  playbackGeneration?: number;
}

const getTrackKey = (t: Pick<Track, "source" | "id">): string => `${t.source}:${t.id}`;

const isValidGeneration = (gen: unknown): gen is number =>
  typeof gen === "number" && Number.isFinite(gen);

const isTrackDetail = (value: TrackDetail | SetTrackOptions | undefined): value is TrackDetail =>
  Boolean(value && "quality" in value && "externalLyrics" in value);

export const useMediaStore = defineStore("media", () => {
  watchLyricPreference();

  // 灵动岛或车机歌词从关闭到开启时补推一次当前歌词，否则关闭期间跳过的推送会让原生侧空着
  watch(
    () => {
      const settings = useSettingsStore();
      return [settings.isDynamicIslandOpen, settings.androidCarBluetoothLyricsEnabled] as const;
    },
    ([islandOpen, carLyricsEnabled]) => {
      if (!isAndroid || (!islandOpen && !carLyricsEnabled)) return;
      lastIslandSignature = "";
      pushDynamicIslandFromMedia();
    },
  );

  /** 当前歌曲轻量信息 */
  const track = shallowRef<Track | null>(null);

  /** 本次播放的解码格式，与搜索结果标注的最高音质分开保存。 */
  const decodedQuality = shallowRef<AudioQuality>();

  /** 当前轨道对应的原生播放代次，用于拦截滞后的解码音质事件。 */
  const playbackGeneration = ref<number | undefined>(undefined);

  /** 早于 trackChanged 到达的单条解码音质暂存，待目标曲目切换完成时消费。 */
  const pendingDecodedQuality = shallowRef<PendingDecodedQuality | null>(null);

  /** 当前播放的来源上下文 */
  const playbackContext = shallowRef<PlaybackContext>();

  /** 当前歌曲详细信息 */
  const detail = shallowRef<TrackDetail | null>(null);

  /** 当前选中的歌词数据 */
  const activeLyric = ref<LyricData>(null);

  /** 当前歌词原始内容 */
  const lyricContent = ref<LyricInput | null>(null);

  /** 歌词是否正在加载 */
  const lyricLoading = ref(false);

  /** 当前歌词行索引，-1 表示无匹配 */
  const lyricIndex = ref(-1);

  /** 当前歌词格式 */
  const lyricFormat = computed((): LyricFormat | null => activeLyric.value?.format ?? null);

  /** 当前歌词解析结果 */
  const parsedLyric = shallowRef<LyricLine[]>([]);

  /** 上一次推给灵动岛的内容签名，避免同一次切歌内重复序列化整份歌词 */
  let lastIslandSignature = "";

  /** 当前歌词文件制作者列表 */
  const lyricAuthors = ref<string[]>([]);

  /** 同步当前歌词源到主进程 */
  const syncToMain = (): void => {
    try {
      const payload = {
        track: track.value ? toRaw(track.value) : null,
        lyric: toRaw(parsedLyric.value),
        source: activeLyric.value ? toRaw(activeLyric.value) : null,
      };
      window.api?.nowPlaying.update(payload);
    } catch (error) {
      console.error("[media] syncToMain failed", error);
    }
    // Android 灵动岛：推送歌词数据 + 歌曲信息
    if (isAndroid) {
      pushDynamicIslandFromMedia();
    }
  };

  /**
   * 将当前歌词与歌曲信息推送到原生灵动岛/车机蓝牙歌词。
   * 逐字歌词（任一行 words 长度 > 1）走 yrcJson，行级歌词走 lrcJson，
   * 与 DynamicIslandService.activeLines 的 wordMode && yrcLines 非空判断对齐。
   *
   * 每次切歌会连续触发 resetLyricState / setLyric / 简繁转换多次 syncToMain，
   * 未变化时整份歌词重复序列化过桥会挤占主线程；这里按内容去重，灵动岛与车机歌词
   * 均未开启时跳过。
   */
  const pushDynamicIslandFromMedia = (): void => {
    const settings = useSettingsStore();
    const islandOpen = settings.isDynamicIslandOpen;
    const carLyricsEnabled = Boolean(settings.androidCarBluetoothLyricsEnabled);
    if (!islandOpen && !carLyricsEnabled) return;
    const lines = toRaw(parsedLyric.value);
    const t = track.value;
    const signature = `${t?.id ?? ""}|${lines.length}|${lines[0]?.startTime ?? -1}|${
      lines[lines.length - 1]?.startTime ?? -1
    }|${t?.title ?? ""}`;
    if (signature === lastIslandSignature) return;
    lastIslandSignature = signature;
    const hasWordLyric = lines.some((line) => line.words.length > 1);
    const json = JSON.stringify(lines);
    pushDynamicIslandData(hasWordLyric ? "[]" : json, hasWordLyric ? json : "[]");
    if (!islandOpen) return;
    pushDynamicIslandSongInfo(
      t?.title ?? "",
      t?.artists
        ?.map((a) => a.name)
        .filter(Boolean)
        .join("、") ?? "",
    );
  };

  /**
   * 写入当前播放的真实解码音质；传 undefined 时同时清空当前与暂存音质。
   * 携带播放代次且早于当前代次时忽略，防止旧流滞后事件覆盖新流。
   */
  const setDecodedQuality = (quality: AudioQuality | undefined, generation?: number): void => {
    const hasGen = isValidGeneration(generation);
    if (quality === undefined) {
      decodedQuality.value = undefined;
      pendingDecodedQuality.value = null;
      if (
        hasGen &&
        (playbackGeneration.value === undefined || generation > playbackGeneration.value)
      ) {
        playbackGeneration.value = generation;
      }
      return;
    }
    if (hasGen && playbackGeneration.value !== undefined && generation < playbackGeneration.value) {
      return;
    }
    decodedQuality.value = quality;
    if (hasGen) playbackGeneration.value = generation;
    pendingDecodedQuality.value = null;
  };

  /** 暂存尚未切换到的目标曲目解码音质，避免 audioFormatChanged 先于 trackChanged 到达时被丢弃。 */
  const setPendingDecodedQuality = (pending: PendingDecodedQuality | null): void => {
    if (!pending) {
      pendingDecodedQuality.value = null;
      return;
    }
    const prev = pendingDecodedQuality.value;
    if (
      prev &&
      isValidGeneration(prev.playbackGeneration) &&
      isValidGeneration(pending.playbackGeneration) &&
      pending.playbackGeneration < prev.playbackGeneration
    ) {
      return;
    }
    pendingDecodedQuality.value = pending;
  };

  /**
   * 更新 track
   * @param newTrack - 新的歌曲信息
   * @param detailOrOptions - 新的歌曲详细信息或切歌选项（可携带 playbackGeneration）；换歌且省略 detail 时清空旧 detail
   */
  const setTrack = (newTrack: Track, detailOrOptions?: TrackDetail | SetTrackOptions): void => {
    const newDetail = isTrackDetail(detailOrOptions) ? detailOrOptions : detailOrOptions?.detail;
    const incomingGen = isTrackDetail(detailOrOptions)
      ? undefined
      : isValidGeneration(detailOrOptions?.playbackGeneration)
        ? detailOrOptions.playbackGeneration
        : undefined;

    const isDifferentTrack =
      track.value?.id !== newTrack.id || track.value?.source !== newTrack.source;
    const currentGen = playbackGeneration.value;
    const isOlderGen =
      incomingGen !== undefined && currentGen !== undefined && incomingGen < currentGen;
    const isNewerGen =
      incomingGen !== undefined && (currentGen === undefined || incomingGen > currentGen);

    if (incomingGen !== undefined && !isOlderGen) {
      playbackGeneration.value = incomingGen;
    }

    const nextKey = getTrackKey(newTrack);
    const pending = pendingDecodedQuality.value;
    const pendingMatchesTrack = pending !== null && pending.trackKey === nextKey;
    const pendingMatchesGen =
      pending !== null &&
      (pending.playbackGeneration === undefined ||
        (incomingGen === undefined
          ? currentGen === undefined || pending.playbackGeneration >= currentGen
          : pending.playbackGeneration >= incomingGen));

    if (pendingMatchesTrack && pendingMatchesGen && !isOlderGen) {
      decodedQuality.value = pending.quality;
      if (
        pending.playbackGeneration !== undefined &&
        (playbackGeneration.value === undefined ||
          pending.playbackGeneration > playbackGeneration.value)
      ) {
        playbackGeneration.value = pending.playbackGeneration;
      }
    } else if (isDifferentTrack || isNewerGen) {
      decodedQuality.value = undefined;
    }

    if (pendingMatchesTrack || isDifferentTrack || isNewerGen) {
      pendingDecodedQuality.value = null;
    }

    if (isDifferentTrack) useStatusStore().resetABLoop();
    track.value = newTrack;
    if (newDetail) {
      detail.value = newDetail;
    } else if (isDifferentTrack) {
      detail.value = null;
    }
  };

  /**
   * 更新当前播放的来源上下文
   * @param context - 播放来源上下文
   */
  const setPlaybackContext = (context?: PlaybackContext): void => {
    playbackContext.value = context;
  };

  /**
   * 把 audio-engine 解析出的元数据合并到当前 Track 上
   * 保留身份字段（id/source/serverId/originalId/platform/path）
   * 对未设置/空值的展示字段做兜底填充（duration/quality）
   * streaming 源的 cover/title/artist/album 已经是服务器返回的权威值，绝不被引擎覆盖
   */
  const enrichTrack = (info: MediaInfo, newDetail?: TrackDetail): void => {
    if (!track.value) return;
    const isStreaming = track.value.source === "streaming";
    // 标题为文件名去后缀派生（如拖拽播放）时，让位给引擎提取的内嵌标签标题
    const fileName = track.value.path?.split(/[\\/]/).pop() ?? "";
    const stem = fileName.replace(/\.[^.]+$/, "");
    const hasExplicitTitle = !!track.value.title && track.value.title !== stem;
    const hasExplicitArtists = track.value.artists && track.value.artists.length > 0;
    track.value = {
      ...track.value,
      title: hasExplicitTitle ? track.value.title : info.title || track.value.title,
      artists: hasExplicitArtists
        ? track.value.artists
        : info.artists && info.artists.length > 0
          ? info.artists
          : track.value.artists,
      album: track.value.album ?? info.album,
      duration: track.value.duration > 0 ? track.value.duration : info.duration,
      cover: isStreaming ? track.value.cover : (track.value.cover ?? info.cover),
      quality: info.quality ?? track.value.quality,
    };
    if (newDetail) {
      detail.value = newDetail;
    } else if (info.quality && detail.value) {
      detail.value = { ...detail.value, quality: info.quality };
    }
  };

  /**
   * 兜底封面：当前 track 无封面时把插件命中的远端 URL 填进去
   * 同时写 cover 与 coverOriginal，使全屏大图与背景/取色一并补上；已有封面不覆盖
   * @param url - 封面图片 URL
   */
  const patchCover = (url: string): void => {
    if (!track.value) return;
    if (track.value.cover && track.value.coverOriginal) return;
    track.value = {
      ...track.value,
      cover: track.value.cover || url,
      coverOriginal: track.value.coverOriginal || url,
    };
  };

  /** 重置歌词状态 */
  const resetLyricState = (): void => {
    activeLyric.value = null;
    lyricContent.value = null;
    parsedLyric.value = [];
    lyricAuthors.value = [];
    lyricIndex.value = -1;
    lyricLoading.value = true;
    syncToMain();
  };

  /** 简繁转换竞态 token */
  let transformToken = 0;

  // 监听简繁转换及强迫症设置变化并重新解析当前歌词
  watch(
    () => [useSettingsStore().lyric.cjkTransform, useSettingsStore().preset.uncensorProfanity],
    () => {
      if (activeLyric.value && lyricContent.value) {
        setLyric(activeLyric.value, lyricContent.value);
      }
    },
  );

  /**
   * 原子写入歌词
   * @param source - 歌词源
   * @param input - 主歌词 + 可选翻译 / 音译；传 null 即清空
   */
  const setLyric = (
    source: LyricData,
    input: LyricInput | null,
    options?: { overlay?: boolean },
  ): boolean => {
    let nextLines: LyricLine[] = [];
    const settings = useSettingsStore();
    if (source && input) {
      try {
        const result = parseLyric(
          {
            content: input.content,
            format: source.format,
            translation: input.translation,
            translationFormat: input.translationFormat,
            romaji: input.romaji,
            romajiFormat: input.romajiFormat,
          },
          {
            detectBackground: settings.lyric.detectBackgroundLyrics,
            preferredLang: settings.locale,
            cleanKangxi: true,
            extractMetadata: true,
          },
        );
        nextLines = applyLyricExclude(result.lines, track.value);
        if (source.timeShiftMs) applyTimestampOffset(nextLines, source.timeShiftMs);
        normalizeLyricLines(nextLines);
        // Fuck Mode
        if (settings.preset.uncensorProfanity) {
          applyProfanityUncensor(nextLines);
        }
        applyLyricLanguages(nextLines);
      } catch (e) {
        console.error("[media] parse lyric failed:", e);
        nextLines = [];
      }
    }
    // 解析后无有效行视作无歌词
    const hasContent = nextLines.length > 0;
    // 可选升级失败时不要向播放器或原生歌词层发送空行，也不要重置当前行。
    if (options?.overlay && !hasContent) return false;
    activeLyric.value = hasContent ? source : null;
    lyricContent.value = hasContent ? input : null;
    parsedLyric.value = nextLines;
    lyricAuthors.value =
      hasContent && source && input ? extractLyricAuthors(input.content, source.format) : [];
    lyricIndex.value = -1;
    lyricLoading.value = false;
    syncToMain();

    // 应用 OpenCC 简繁转换
    const cjkMode = settings.lyric.cjkTransform;
    if (hasContent && cjkMode && cjkMode !== "none") {
      const token = ++transformToken;
      applyLyricCjkTransform(nextLines, cjkMode).then((transformed) => {
        if (token !== transformToken) return;
        parsedLyric.value = transformed;
        syncToMain();
      });
    }
    return hasContent;
  };

  /**
   * 根据播放时间更新歌词行索引
   * @param time - 播放时间
   */
  const updateLyricIndex = (time: number): void => {
    lyricIndex.value = findLyricIndex(parsedLyric.value, time, lyricIndex.value);
  };

  /** 清空所有状态 */
  const clear = (): void => {
    useStatusStore().resetABLoop();
    decodedQuality.value = undefined;
    playbackGeneration.value = undefined;
    pendingDecodedQuality.value = null;
    track.value = null;
    playbackContext.value = undefined;
    detail.value = null;
    activeLyric.value = null;
    lyricContent.value = null;
    parsedLyric.value = [];
    lyricAuthors.value = [];
    lyricLoading.value = false;
    lyricIndex.value = -1;
    syncToMain();
  };

  return {
    track,
    decodedQuality,
    playbackGeneration,
    pendingDecodedQuality,
    playbackContext,
    detail,
    activeLyric,
    lyricContent,
    lyricFormat,
    parsedLyric,
    lyricAuthors,
    lyricLoading,
    lyricIndex,
    setTrack,
    setDecodedQuality,
    setPendingDecodedQuality,
    setPlaybackContext,
    enrichTrack,
    patchCover,
    resetLyricState,
    setLyric,
    updateLyricIndex,
    clear,
  };
});
