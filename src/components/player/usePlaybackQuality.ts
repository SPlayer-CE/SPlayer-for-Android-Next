import type { Track } from "@shared/types/player";
import { isPlatform } from "@shared/types/platform";
import { computed, type ComputedRef } from "vue";
import { useMediaStore } from "@/stores/media";
import { isAndroidNative } from "@/utils/platform";
import { getQualityLevel, getQualityLabel, isLosslessQuality } from "@/utils/quality";

/** Android 在线曲目的队列信息可能是资源上限或上次解码结果，不能代表当前播放流。 */
export function usePlaybackQuality(displayTrack: ComputedRef<Track | null | undefined>) {
  const media = useMediaStore();
  const quality = computed(() => {
    const track = displayTrack.value;
    if (isAndroidNative && isPlatform(track?.source) && !track?.cloud) return media.decodedQuality;
    return media.decodedQuality ?? media.detail?.quality ?? track?.quality;
  });
  const currentLevel = computed(() => getQualityLevel(quality.value));
  const qualityLabel = computed(() => getQualityLabel(quality.value));
  const isLossless = computed(() => isLosslessQuality(quality.value));
  return { quality, currentLevel, qualityLabel, isLossless };
}
