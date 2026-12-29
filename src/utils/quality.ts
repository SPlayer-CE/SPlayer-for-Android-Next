import type { AudioQuality } from "@shared/types/player";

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

/** 有损流需要有效码率才能判级，无损流可以直接依据编码、采样率和位深判级。 */
export const getQualityLevel = (quality: AudioQuality | undefined): QualityLevel | undefined => {
  const codec = quality?.codec?.trim().toLowerCase();
  if (!quality || !codec || codec === "unknown") return undefined;
  if (isLosslessCodec(codec)) {
    if (quality.sampleRate >= 96000 && quality.bitsPerSample >= 24) return "hi-res";
    return "lossless";
  }
  if (!Number.isFinite(quality.bitRate) || quality.bitRate <= 0) return undefined;
  const kbps = quality.bitRate / 1000;
  if (kbps >= 320) return "hq";
  if (kbps >= 192) return "sq";
  return "lq";
};

/** 未判定时显示占位，避免把未知格式标为低音质。 */
export const getQualityLabel = (quality: AudioQuality | undefined): string => {
  const level = getQualityLevel(quality);
  return level ? QUALITY_LABELS[level] : "—";
};

export const getQualityFullLabel = (quality: AudioQuality | undefined): string => {
  const level = getQualityLevel(quality);
  return level ? QUALITY_FULL_LABELS[level] : "—";
};

/** 是否为无损级别（hi-res 或 lossless） */
export const isLosslessQuality = (quality: AudioQuality | undefined): boolean => {
  const level = getQualityLevel(quality);
  return level === "hi-res" || level === "lossless";
};
