<script setup lang="ts">
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import { QUALITY_LABELS, type QualityLevel } from "@/utils/quality";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { usePlaybackQuality } from "@/components/player/usePlaybackQuality";
import * as player from "@/core/player";
import { isPlatform } from "@shared/types/platform";

const props = withDefaults(defineProps<{ cover?: boolean; interactive?: boolean }>(), {
  cover: false,
  interactive: true,
});
const emit = defineEmits<{ "update:open": [open: boolean] }>();

const { t } = useI18n();
const media = useMediaStore();
const settings = useSettingsStore();

/** 是否支持切换在线音质 */
const canSwitchQuality = computed(
  () => props.interactive && isPlatform(media.track?.source) && !media.track?.cloud,
);

const { qualityLabel, currentLevel, isLossless } = usePlaybackQuality(computed(() => media.track));

/** 音质偏好下拉选项 */
const qualityOptions = computed<SSelectOption[]>(() => [
  { value: "lq", label: t("settings.songLevel.lq") },
  { value: "sq", label: t("settings.songLevel.sq") },
  { value: "hq", label: t("settings.songLevel.hq") },
  { value: "lossless", label: t("settings.songLevel.lossless") },
  { value: "hi-res", label: t("settings.songLevel.hi-res") },
]);

const chipBase =
  "inline-flex min-w-9 shrink-0 items-center justify-center px-2 py-1 leading-none rounded-md border border-solid text-xs";

/** 切换音质 */
const onQualityChange = (value: string | number | boolean): void => {
  const level = value as QualityLevel;
  // 点击实播档位只同步偏好。降档后重新选择偏好档位仍应允许重试。
  settings.player.songLevel = level;
  if (level !== currentLevel.value) void player.reloadCurrentTrack();
};
</script>

<template>
  <SPopselect
    v-if="canSwitchQuality && media.track"
    :key="`${media.track.source}:${media.track.id}`"
    :model-value="currentLevel"
    :options="qualityOptions"
    side="top"
    :side-offset="8"
    :cover="cover"
    content-class="quality-control-popup"
    @update:open="emit('update:open', $event)"
    @update:model-value="onQualityChange"
  >
    <template #header>
      <div
        :class="[
          'w-0 min-w-full shrink-0 px-2.5 pt-2 pb-1.5 text-xs leading-snug border-b border-b-solid',
          cover
            ? 'text-cover/55 border-b-white/10'
            : 'text-on-surface-variant/70 border-b-on-surface/8',
        ]"
      >
        <div class="mb-0.5 text-sm font-medium" :class="cover ? 'text-cover' : 'text-on-surface'">
          {{ t("settings.songLevel.switchTitle") }}
        </div>
        {{
          currentLevel && currentLevel !== settings.player.songLevel
            ? t("settings.songLevel.preferred", {
                level: QUALITY_LABELS[settings.player.songLevel],
              })
            : t("settings.songLevel.switchHint")
        }}
      </div>
    </template>
    <template #trigger>
      <slot
        name="trigger"
        :quality-label="qualityLabel"
        :is-lossless="isLossless"
        :can-switch="true"
      >
        <span
          :class="[
            chipBase,
            'cursor-pointer transition-colors',
            cover
              ? 'border-cover/30 text-cover/80 can-hover:hover:border-cover/60'
              : 'border-on-surface-variant/30 text-on-surface-variant can-hover:hover:border-on-surface-variant/60',
          ]"
        >
          {{ qualityLabel }}
        </span>
      </slot>
    </template>
  </SPopselect>
  <STooltip
    v-else-if="media.track"
    :disabled="!interactive"
    :content="t('settings.songLevel.unsupportedHint')"
    :side-offset="16"
    side="top"
  >
    <slot
      name="trigger"
      :quality-label="qualityLabel"
      :is-lossless="isLossless"
      :can-switch="false"
    >
      <span
        :class="[
          chipBase,
          cover
            ? 'border-cover/25 text-cover/55'
            : 'border-on-surface-variant/25 text-on-surface-variant/80',
        ]"
      >
        {{ qualityLabel }}
      </span>
    </slot>
  </STooltip>
</template>
