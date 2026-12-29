import type { Track } from "@shared/types/player";
import type { KGSongUrlResponse } from "@shared/types/platform/kugou";
import { ErrorCode } from "@shared/types/errors";
import type { QualityLevel } from "@/utils/quality";
import { kugouCall } from "@/apis/kugou";

export type KugouPlayUrlResult =
  | { available: true; url: string; isTrial: boolean; isFallback: boolean }
  | { available: false; errorCode: ErrorCode };

export const resolveKugouUrl = async (
  track: Track,
  level: QualityLevel,
): Promise<KugouPlayUrlResult> => {
  try {
    const result = await kugouCall<KGSongUrlResponse>("song_url", {
      hash: track.id,
      audioId: track.extId,
      albumId: track.album?.id,
      // 搜索结果可能缺少音质信息，交由 KG 接口按可用版本逐档回退。
      level,
      durationMs: track.duration,
    });
    if (result.code === 200 && result.data?.url) {
      const isFallback =
        typeof result.data.isFallback === "boolean"
          ? result.data.isFallback
          : Boolean(result.data.level && result.data.level !== level);
      return {
        available: true,
        url: result.data.url,
        isTrial: Boolean(result.data.isTrial),
        isFallback,
      };
    }
  } catch (error) {
    console.warn("[kugou] resolve URL failed:", error);
  }
  return { available: false, errorCode: ErrorCode.URL_RESOLVE_FAILED };
};
