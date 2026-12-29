import type { Track, TrackDetail } from "@shared/types/player";
import type {
  LyricData,
  LyricFormat,
  LyricInput,
  LyricManualMatch,
  LyricMatchResult,
} from "@shared/types/lyrics";
import type { Platform } from "@shared/types/platform";
import { isPlatform } from "@shared/types/platform";
import { detectFormat } from "lyric-kit";
import { useSettingsStore } from "@/stores/settings";
import { usePluginsStore } from "@/stores/plugins";
import { DEFAULT_LYRIC_FORMAT_ORDER, DEFAULT_LYRIC_SOURCE_ORDER } from "@/types/settings";
import { requestPlatformLyric, requestStreamingLyric, requestTTMLOverlay } from "./request";
import { isValidTtmlLyric } from "@shared/utils/lyric";
import { parseMainLines, verifyCandidate } from "./verify";

/** 支持 AMLL TTML DB 的平台列表 */
const TTML_PLATFORMS = ["netease", "qqmusic"] as const;

/** 单个平台返回的在线歌词 */
export interface OnlineResult {
  source: { source: "online"; format: LyricFormat; platform: Platform };
  input: LyricInput;
}

/** 已解析的歌词候选 */
export interface ResolvedLyric {
  source: NonNullable<LyricData>;
  input: LyricInput;
  /** 用户手动选择的歌词，不再被 TTML 升级或偏好切换覆盖 */
  pinned?: boolean;
}

/** 本地歌词读取结果 */
export type LocalLyric = { source: NonNullable<LyricData>; content: string };

/** 匹配结果转为在线歌词结果 */
const toOnlineResult = (data: LyricMatchResult): OnlineResult => ({
  source: { source: "online", format: data.format, platform: data.platform },
  input: {
    content: data.content,
    translation: data.translation,
    translationFormat: data.translationFormat,
    romaji: data.romaji,
    romajiFormat: data.romajiFormat,
  },
});

/** 请求并转换指定平台歌词 */
const resolvePlatformLyric = async (
  platform: Platform,
  track: Track,
): Promise<OnlineResult | null> => {
  const result = await requestPlatformLyric(platform, track);
  return result ? toOnlineResult(result) : null;
};

/**
 * 请求并解析流媒体服务端歌词
 * @param track - 歌曲信息
 * @returns 服务端歌词，不存在则返回 null
 */
export const resolveStreamingLyric = async (track: Track): Promise<ResolvedLyric | null> => {
  const text = await requestStreamingLyric(track);
  if (!text?.trim()) return null;
  return { source: { source: "external", format: detectFormat(text) }, input: { content: text } };
};

/** 提取内嵌歌词兜底 */
export const embeddedLyricFromDetail = (detail: TrackDetail | null): LocalLyric | null => {
  if (!detail?.embeddedLyric) return null;
  return {
    source: { source: "embedded", format: detectFormat(detail.embeddedLyric) },
    content: detail.embeddedLyric,
  };
};

/** 平台主格式可达列表 */
const PLATFORM_MAIN_FORMATS: Record<Platform, LyricFormat[]> = {
  netease: ["yrc", "lrc"],
  qqmusic: ["qrc", "lrc"],
  kugou: ["krc", "lrc"],
};

/**
 * 判断在指定平台是否能拿到比本地更优的主格式
 * @param platform - 平台
 * @param localFormat - 本地格式
 * @param formatOrder - 格式优先级
 */
const platformCanUpgrade = (
  platform: Platform,
  localFormat: LyricFormat,
  formatOrder: readonly LyricFormat[],
): boolean => {
  const localIdx = formatOrder.indexOf(localFormat);
  if (localIdx === -1) return true;
  for (const format of PLATFORM_MAIN_FORMATS[platform] ?? []) {
    const idx = formatOrder.indexOf(format);
    if (idx !== -1 && idx < localIdx) return true;
  }
  return false;
};

/**
 * 判断 candidateFormat 是否比 currentFormat 更优（优先级更高）
 * @param candidateFormat - 候选格式
 * @param currentFormat - 当前格式（为 null 时直接判定为更优）
 */
export const isBetterFormat = (
  candidateFormat: LyricFormat,
  currentFormat: LyricFormat | null,
): boolean => {
  if (!currentFormat) return true;
  const order = useSettingsStore().lyric.lyricFormatOrder ?? DEFAULT_LYRIC_FORMAT_ORDER;
  const currIdx = order.indexOf(currentFormat);
  const candIdx = order.indexOf(candidateFormat);
  const currRank = currIdx === -1 ? order.length : currIdx;
  const candRank = candIdx === -1 ? order.length : candIdx;
  return candRank < currRank;
};

/** 判断在线结果是否优于本地歌词 */
const isOnlineResultUpgrade = (result: OnlineResult, localFormat: LyricFormat): boolean =>
  isBetterFormat(result.source.format, localFormat);

interface OnlinePreferenceOptions {
  hasLocal: boolean;
  localFormat: LyricFormat | null;
  /** 本地基准歌词原文，提供时用于校验在线候选并触发同平台补试 */
  localContent?: string;
  onCandidate?: (result: OnlineResult) => void;
  shouldContinue?: () => boolean;
}

/**
 * 按当前歌词来源偏好获取在线歌词
 * @param track - 歌曲信息
 * @param options - 本地歌词与竞态选项
 */
export const resolveOnlineByPreference = async (
  track: Track,
  options: OnlinePreferenceOptions,
): Promise<OnlineResult | null> => {
  const settings = useSettingsStore();
  const preference = settings.lyric.lyricSourcePreference;
  const isCurrent = options.shouldContinue ?? (() => true);
  if (preference === "self") {
    return isPlatform(track.source) ? resolvePlatformLyric(track.source, track) : null;
  }
  if (preference !== "auto") {
    const preferred = await resolvePlatformLyric(preference, track);
    if (!isCurrent()) return null;
    if (preferred) return preferred;
  }

  const order = settings.lyric.lyricSourceOrder ?? DEFAULT_LYRIC_SOURCE_ORDER;
  const formatOrder = settings.lyric.lyricFormatOrder ?? DEFAULT_LYRIC_FORMAT_ORDER;
  let candidates: Platform[] =
    preference === "auto" ? [...order] : order.filter((p) => p !== preference);
  if (options.hasLocal) {
    if (!settings.lyric.smartPreferOnline || !options.localFormat) return null;
    candidates = candidates.filter((platform) =>
      platformCanUpgrade(platform, options.localFormat!, formatOrder),
    );
    if (candidates.length === 0) return null;
  }

  if (settings.lyric.smartPreferOnline) {
    const baselineLines =
      options.localContent && options.localFormat
        ? parseMainLines(options.localFormat, options.localContent)
        : [];
    let best: OnlineResult | null = null;
    const localIdx =
      options.hasLocal && options.localFormat ? formatOrder.indexOf(options.localFormat) : -1;
    let bestRank = localIdx === -1 ? Infinity : localIdx;
    await Promise.all(
      candidates.map(async (platform) => {
        const result = await resolvePlatformLyric(platform, track);
        if (!isCurrent() || !result) return;
        let accepted: OnlineResult | null = result;
        if (baselineLines.length > 0) {
          accepted = await verifyCandidate(
            baselineLines,
            parseMainLines(result.source.format, result.input.content),
            result,
            track,
          );
          if (!isCurrent()) return;
          if (!accepted) {
            const fallback = await resolveFallbackCandidate(
              platform,
              track,
              baselineLines,
              isCurrent,
            );
            if (!isCurrent()) return;
            accepted = fallback?.result ?? null;
          }
        }
        if (!accepted) return;
        const idx = formatOrder.indexOf(accepted.source.format);
        const rank = idx === -1 ? Infinity : idx;
        if (rank < bestRank) {
          best = accepted;
          bestRank = rank;
          options.onCandidate?.(accepted);
        }
      }),
    );
    return isCurrent() ? best : null;
  }

  for (const platform of candidates) {
    const result = await resolvePlatformLyric(platform, track);
    if (!isCurrent()) return null;
    if (!result) continue;
    if (
      options.hasLocal &&
      options.localFormat &&
      !isOnlineResultUpgrade(result, options.localFormat)
    ) {
      continue;
    }
    return result;
  }
  return null;
};

/** 判断是否应该尝试 TTML 升级 */
const shouldTryTTMLByFormat = (mainFormat: LyricFormat): boolean => {
  const settings = useSettingsStore();
  if (!settings.system.lyric.enableOnlineTTMLLyric) return false;
  if (settings.lyric.lyricSourcePreference === "self") return false;
  const order = settings.lyric.lyricFormatOrder ?? DEFAULT_LYRIC_FORMAT_ORDER;
  const ttmlIdx = order.indexOf("ttml");
  if (ttmlIdx === -1) return false;
  const mainIdx = order.indexOf(mainFormat);
  return mainIdx === -1 || ttmlIdx < mainIdx;
};

/**
 * 拉取在线歌词对应的 TTML 覆盖版本
 * @param track - 歌曲信息
 * @param online - 在线歌词结果
 */
export const resolveTTMLOverlay = async (
  track: Track,
  online: OnlineResult,
): Promise<ResolvedLyric | null> => {
  if (!shouldTryTTMLByFormat(online.source.format)) return null;
  const candidates = await Promise.all(
    TTML_PLATFORMS.map(async (platform) => ({
      platform,
      // 单个平台超时/失败不影响另一平台候选
      response: await requestTTMLOverlay(track, platform).catch(() => null),
    })),
  );
  // 按平台 ID 直取与自定义镜像属于精确命中优先采用；歌名搜索兜底为模糊匹配，需与当前主歌词比对版本
  const ordered = [...candidates].sort((a, b) => {
    const aExact = a.response?.ok && a.response.matchType !== "search" ? 0 : 1;
    const bExact = b.response?.ok && b.response.matchType !== "search" ? 0 : 1;
    return aExact - bExact;
  });
  const baselineLines = parseMainLines(online.source.format, online.input.content);
  for (const { platform, response } of ordered) {
    // 拦截负缓存哨兵、HTML 错误页与无 <p> 的空 TTML 壳，绝不交给 setLyric 覆盖有效歌词
    if (!response?.ok || !isValidTtmlLyric(response.data)) continue;
    const result: ResolvedLyric = {
      source: { source: "online", format: "ttml", platform },
      input: { content: response.data },
    };
    if (response.matchType !== "search") return result;
    // 无基准或解析不出行时无从比较，与平台搜索处理一致放行
    if (baselineLines.length === 0) return result;
    const verified = await verifyCandidate(
      baselineLines,
      parseMainLines("ttml", response.data),
      result,
      track,
    );
    if (verified) return verified;
  }
  return null;
};

/**
 * 按歌词来源偏好解析流媒体歌词
 * @param track - 流媒体歌曲
 * @param shouldContinue - 竞态检查
 * @returns 最终歌词候选，不存在则返回 null
 */
export const resolveStreamingByPreference = async (
  track: Track,
  shouldContinue: () => boolean = () => true,
): Promise<ResolvedLyric | null> => {
  const preference = useSettingsStore().lyric.lyricSourcePreference;
  let serverLyric: ResolvedLyric | null = null;

  if (preference === "self" || preference === "auto") {
    serverLyric = await resolveStreamingLyric(track);
    if (!shouldContinue()) return null;
    if (preference === "self") return serverLyric;
  }

  const online = await resolveOnlineByPreference(track, {
    hasLocal: !!serverLyric,
    localFormat: serverLyric?.source.format ?? null,
    shouldContinue,
  });
  if (!shouldContinue()) return null;
  if (online) {
    const ttml = await resolveTTMLOverlay(track, online);
    if (!shouldContinue()) return null;
    return ttml ?? { source: online.source, input: online.input };
  }
  if (serverLyric || preference === "auto") return serverLyric;

  return resolveStreamingLyric(track);
};

/**
 * 从本地 TTML 仓库解析歌词
 * @param track - 歌曲信息
 * @returns 本地仓库歌词，不存在则返回 null
 */
export const resolveLocalRepoLyric = async (track: Track): Promise<ResolvedLyric | null> => {
  const settings = useSettingsStore();
  if (
    !settings.system.localLyric?.enableLocalTTMLOverride ||
    !settings.system.localLyric?.repoDir
  ) {
    return null;
  }
  const resp = await window.api.lyrics.matchLocalTTML(track);
  if (!resp.ok || !resp.data) return null;
  return { source: { source: "external", format: "ttml" }, input: { content: resp.data } };
};

/** 最佳候选被拒时最多补试的同平台候选数 */
const FALLBACK_CANDIDATE_LIMIT = 3;

/**
 * 按平台歌曲 id 请求歌词；KG 取词依赖歌名和时长，需带上候选自身信息
 * @param track - 当前播放歌曲信息
 * @param platform - 目标平台
 * @param match - 手动选择或候选
 * @returns 对应在线歌词，不存在则返回 null
 */
const requestPlatformMatch = async (
  track: Track,
  platform: Platform,
  match: LyricManualMatch,
): Promise<OnlineResult | null> => {
  const resp = await window.api.lyrics.matchById(platform, match.id, {
    ...track,
    title: match.name,
    duration: match.duration ?? track.duration,
  });
  return resp.ok && resp.data ? toOnlineResult(resp.data) : null;
};

/**
 * 请求手动选择或候选对应的歌词
 * @param track - 当前歌曲信息
 * @param match - 手动选择或候选
 * @returns 对应歌词，不存在则返回 null
 */
export const requestManualLyric = async (
  track: Track,
  match: LyricManualMatch,
): Promise<ResolvedLyric | null> => {
  if (match.platform === "ttml") {
    const ttml = await window.api.lyrics.fetchTTMLById(match.id);
    if (!ttml.ok || !ttml.data) return null;
    return { source: { source: "online", format: "ttml" }, input: { content: ttml.data } };
  }
  return requestPlatformMatch(track, match.platform, match);
};

/**
 * 最佳候选内容不符时，补试同平台其他同名同歌手的版本并记住通过验证的映射
 * @param platform - 平台
 * @param track - 歌曲信息
 * @param baselineLines - 验证基准歌词行
 * @param isCurrent - 竞态检查
 * @returns 通过验证的歌词，没有则返回 null
 */
export const resolveFallbackCandidate = async (
  platform: Platform,
  track: Track,
  baselineLines: ReturnType<typeof parseMainLines>,
  isCurrent: () => boolean,
): Promise<{ result: OnlineResult } | null> => {
  const keyword = [track.title, ...(track.artists ?? []).map((artist) => artist.name)].join(" ");
  let searchResp: Awaited<ReturnType<typeof window.api.lyrics.searchCandidates>>;
  try {
    searchResp = await window.api.lyrics.searchCandidates(platform, keyword, track);
  } catch {
    return null;
  }
  if (!searchResp.ok || !isCurrent()) return null;
  const title = track.title.toLowerCase();
  const candidates = searchResp.data
    .filter(
      (candidate) =>
        !candidate.best &&
        candidate.tags.includes("artist") &&
        candidate.name.toLowerCase().includes(title),
    )
    .slice(0, FALLBACK_CANDIDATE_LIMIT);
  for (const candidate of candidates) {
    let result: ResolvedLyric | null = null;
    try {
      result = await requestManualLyric(track, candidate);
    } catch {
      result = null;
    }
    if (!isCurrent()) return null;
    const lines =
      result && result.source.format !== "ttml"
        ? parseMainLines(result.source.format, result.input.content)
        : [];
    if (!result || lines.length === 0) continue;
    const accepted = await verifyCandidate(baselineLines, lines, result, track);
    if (!isCurrent()) return null;
    if (accepted) {
      void window.api.lyrics.rememberMatch(track, platform, candidate.id, {
        name: candidate.name,
        duration: candidate.duration,
      });
      return { result: accepted as OnlineResult };
    }
  }
  return null;
};

/**
 * 解析用户指定的歌词，手动选择优先于本地 TTML 歌词库
 * 手动选择暂时取不到时不阻塞播放，继续走后续来源
 * @param track - 歌曲信息
 * @returns 用户指定的歌词，不存在则返回 null
 */
export const resolveUserLyric = async (track: Track): Promise<ResolvedLyric | null> => {
  try {
    const match = await window.api.lyrics.getManualMatch(track);
    const lyric = match && (await requestManualLyric(track, match));
    if (lyric) return { ...lyric, pinned: true };
  } catch (err) {
    console.warn("[lyric] resolve manual lyric failed, fallback to auto:", err);
  }
  return resolveLocalRepoLyric(track);
};

/**
 * 从插件解析歌词
 * @param track - 歌曲信息
 * @returns 首个有效插件歌词，不存在则返回 null
 */
export const resolvePluginLyric = async (track: Track): Promise<ResolvedLyric | null> => {
  const plugins = usePluginsStore();
  for (const info of plugins.list) {
    if (!info.enabled || info.status.state !== "ready") continue;
    for (const [source, cap] of Object.entries(info.status.sources)) {
      if (!cap.actions.includes("musicLyric")) continue;
      const resp = await window.api.plugins.matchLyric({
        pluginId: info.manifest.id,
        source,
        track,
      });
      if (!resp.ok || !resp.data) continue;
      const content = resp.data.awlyric ?? resp.data.lyric;
      if (!content?.trim()) continue;
      return {
        source: { source: "online", format: detectFormat(content) },
        input: { content, translation: resp.data.tlyric, romaji: resp.data.rlyric },
      };
    }
  }
  return null;
};

/** 插件歌词是否优先于内置来源 */
export const isPluginLyricPreferred = (): boolean =>
  useSettingsStore().lyric.preferPluginLyric === true;

/**
 * 为下一首歌曲解析最终歌词结果
 * 本地歌曲依赖实际加载后的 TrackDetail，不在此处提前解析
 * @param track - 候选歌曲
 * @param shouldContinue - 竞态检查
 * @returns 最终歌词，不存在或不支持预载则返回 null
 */
export const resolveLyricForPreload = async (
  track: Track,
  shouldContinue: () => boolean,
): Promise<ResolvedLyric | null> => {
  if (track.source === "local") return null;

  const userLyric = await resolveUserLyric(track);
  if (!shouldContinue()) return null;
  if (userLyric) return userLyric;

  // 插件优选：请求先行发出，与下方正常解析并发
  const pluginTask = isPluginLyricPreferred() ? resolvePluginLyric(track) : null;

  if (track.source === "streaming") {
    const streaming = await resolveStreamingByPreference(track, shouldContinue);
    if (!shouldContinue()) return null;
    if (pluginTask) {
      const plugin = await pluginTask;
      if (!shouldContinue()) return null;
      if (plugin && isBetterFormat(plugin.source.format, streaming?.source.format ?? null)) {
        return plugin;
      }
      return streaming ?? plugin ?? null;
    }
    if (streaming) return streaming;
    const plugin = await resolvePluginLyric(track);
    return shouldContinue() ? plugin : null;
  }

  const online = await resolveOnlineByPreference(track, {
    hasLocal: false,
    localFormat: null,
    shouldContinue,
  });
  if (!shouldContinue()) return null;
  let normal: ResolvedLyric | null = null;
  if (online) {
    const ttml = await resolveTTMLOverlay(track, online);
    if (!shouldContinue()) return null;
    normal = ttml ?? { source: online.source, input: online.input };
  }
  if (pluginTask) {
    const plugin = await pluginTask;
    if (!shouldContinue()) return null;
    if (plugin && isBetterFormat(plugin.source.format, normal?.source.format ?? null)) {
      return plugin;
    }
    return normal ?? plugin ?? null;
  }
  if (normal) return normal;

  const plugin = await resolvePluginLyric(track);
  return shouldContinue() ? plugin : null;
};
