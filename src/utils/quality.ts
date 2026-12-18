import type { AudioQuality, Track } from "@shared/types/player";

/** 音质等级 */
export type QualityLevel = "hi-res" | "lossless" | "hq" | "sq" | "lq";

/** 无损编解码器 */
const LOSSLESS_CODECS = new Set(["flac", "alac", "ape", "wav", "aiff", "wavpack", "tta"]);

/**
 * 判断编解码器是否为无损格式
 * @param codec - 编解码器名称
 * @returns 是否为无损格式
 */
export const isLosslessCodec = (codec: string): boolean => LOSSLESS_CODECS.has(codec.toLowerCase());

/** 等级短码文案 */
export const QUALITY_LABELS: Record<QualityLevel, string> = {
  "hi-res": "Hi-Res",
  lossless: "Lossless",
  hq: "HQ",
  sq: "SQ",
  lq: "LQ",
};

/** 等级完整文案 */
const QUALITY_FULL_LABELS: Record<QualityLevel, string> = {
  "hi-res": "Hi-Res",
  lossless: "Lossless",
  hq: "High Quality",
  sq: "Standard Quality",
  lq: "Low Quality",
};

/**
 * 判断音质等级；信息不全时回落到 LQ
 * @param quality - AudioQuality；undefined / 无 codec 时按最低档处理
 * @returns 音质等级
 */
export const getQualityLevel = (quality: AudioQuality | undefined): QualityLevel => {
  if (!quality || !quality.codec || quality.codec === "unknown") return "lq";
  const isLossless = isLosslessCodec(quality.codec);
  if (isLossless) {
    if (quality.sampleRate >= 96000 && quality.bitsPerSample >= 24) return "hi-res";
    return "lossless";
  }
  const kbps = quality.bitRate / 1000;
  if (kbps >= 320) return "hq";
  if (kbps >= 192) return "sq";
  return "lq";
};

/**
 * 取音质等级短码文案
 * @param quality - 音质信息；缺少信息时使用默认 LQ
 * @returns 短码文案（LQ / SQ / HQ / Lossless / Hi-Res）
 */
export const getQualityLabel = (quality: AudioQuality | undefined): string =>
  QUALITY_LABELS[getQualityLevel(quality)];

/**
 * 取音质等级完整文案
 * @param quality - 音质信息；缺少信息时使用默认 Low Quality
 * @returns 完整文案（Low Quality / Standard Quality / High Quality / Lossless / Hi-Res）
 */
export const getQualityFullLabel = (quality: AudioQuality | undefined): string =>
  QUALITY_FULL_LABELS[getQualityLevel(quality)];

/** 是否为无损级别（hi-res 或 lossless） */
export const isLosslessQuality = (quality: AudioQuality | undefined): boolean => {
  const level = getQualityLevel(quality);
  return level === "hi-res" || level === "lossless";
};

/**
 * 当前播放音质展示
 * 仅用于当前播放 UI，对齐用户本次请求的档位，避免沿用歌曲详情里的最高可用品质
 * @param songLevel - 用户设置的播放音质档位
 * @returns 对应的音质元数据
 */
export const getNeteasePlaybackQuality = (songLevel: QualityLevel): AudioQuality => {
  switch (songLevel) {
    case "lq":
      return {
        codec: "mp3",
        sampleRate: 44100,
        bitsPerSample: 16,
        bitRate: 128000,
        channels: 2,
      };
    case "sq":
      return {
        codec: "mp3",
        sampleRate: 44100,
        bitsPerSample: 16,
        bitRate: 192000,
        channels: 2,
      };
    case "hq":
      return {
        codec: "mp3",
        sampleRate: 44100,
        bitsPerSample: 16,
        bitRate: 320000,
        channels: 2,
      };
    case "lossless":
      return {
        codec: "flac",
        sampleRate: 44100,
        bitsPerSample: 16,
        bitRate: 999000,
        channels: 2,
      };
    case "hi-res":
      return {
        codec: "flac",
        sampleRate: 96000,
        bitsPerSample: 24,
        bitRate: 3000000,
        channels: 2,
      };
  }
};

/**
 * 将在线播放实际档位回填到 NCM 曲目的展示音质
 * @param track - 原始 Track
 * @param songLevel - 用户设置的播放音质档位
 * @returns 回填音质后的 Track；非 NCM 曲目原样返回
 */
export const withNeteasePlaybackQuality = (track: Track, songLevel: QualityLevel): Track =>
  track.source === "netease" ? { ...track, quality: getNeteasePlaybackQuality(songLevel) } : track;
