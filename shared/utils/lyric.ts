import type { LyricLine } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";

const POSITIVE_INT_RE = /^[1-9]\d*$/;

/** 判断是否为合法的正整数数字歌曲 ID */
export const isNumericSongId = (value: string | undefined): value is string => {
  if (!value) return false;
  const trimmed = value.trim();
  if (!POSITIVE_INT_RE.test(trimmed)) return false;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0;
};

/**
 * 解析 QM 歌词接口可用的数字 songID：
 * - 优先使用正整数 extId
 * - 缺少 extId 时，仅当 id 为正整数且长度小于 14 位（避免把 14 位全数字 songmid 误当 songID）时返回
 * - 其余情况（如普通/全数字 songmid）返回 null，交由调用方回退按标题/歌手搜索
 */
export const resolveQQMusicLyricLookupId = (track: Track): string | null => {
  if (isNumericSongId(track.extId)) return track.extId.trim();
  const id = track.id?.trim();
  if (id && id.length < 14 && isNumericSongId(id)) return id;
  return null;
};

/**
 * 根据播放时间查找当前歌词行索引（二分查找）
 * @param lines 已按 startTime 排序的歌词行数组
 * @param time 当前播放时间（毫秒）
 * @param prevIndex 上一次的索引，用于快速路径优化
 * @returns 匹配的行索引，无匹配返回 -1
 */
export const findLyricIndex = (lines: LyricLine[], time: number, prevIndex = -1): number => {
  if (lines.length === 0) return -1;

  // 快速路径：当前索引仍然有效
  if (prevIndex >= 0 && prevIndex < lines.length) {
    const current = lines[prevIndex];
    if (time >= current.startTime && time < current.endTime) return prevIndex;
    // 检查下一行（正常播放最常见的情况）
    const next = lines[prevIndex + 1];
    if (next && time >= next.startTime && time < next.endTime) return prevIndex + 1;
  }

  // 二分查找：找最后一个 startTime <= time 的行
  let lo = 0;
  let hi = lines.length - 1;
  let result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].startTime <= time) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  // 在该行时间范围内，或处于该行 endTime 与下一行 startTime 之间的间隙，都停留在该行
  if (result >= 0) {
    if (time < lines[result].endTime) return result;
    const next = lines[result + 1];
    if (!next || time < next.startTime) return result;
  }

  // 跳过背景歌词行，往前找最近的主歌词行
  while (result >= 0 && lines[result].isBG) result--;

  return result;
};

/**
 * 查找当前时间下所有激活的歌词行索引（支持对唱、背景行等时间重叠场景）
 * @param lines 已按 startTime 排序的歌词行数组
 * @param time 当前播放时间（毫秒）
 * @returns 所有 startTime <= time < endTime 的行索引
 */
export const findActiveLyricIndices = (lines: LyricLine[], time: number): number[] => {
  const result: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (time >= line.startTime && time < line.endTime) result.push(i);
    else if (line.startTime > time) break;
  }
  return result;
};

/**
 * 校验字符串是否为合法的 TTML 歌词正文
 * 拦截负缓存哨兵字面量 "negative" 以及镜像 200 返回的 HTML 错误页等非 TTML 内容
 */
export const isValidTtmlLyric = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed === "negative") return false;
  // 空 <tt> 壳（无 <p> 歌词行）不算有效 TTML
  return (
    trimmed.startsWith("<") &&
    /<tt(?:\s|>)/i.test(trimmed) &&
    /<\/tt>\s*$/i.test(trimmed) &&
    /<p(?:\s|>)/i.test(trimmed)
  );
};
