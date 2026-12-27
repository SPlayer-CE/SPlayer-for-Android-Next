<script setup lang="ts">
import { playbackPointers } from "@/components/player/playbackPointers";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useThemeStore } from "@/stores/theme";
import * as player from "@/core/player";
import { useDragOpenPlayer } from "@/composables/useDragOpenPlayer";
import { useTogetherEnabled } from "@/composables/useTogetherDialog";
import { useTogetherPresence } from "@/composables/useTogetherPresence";
import IconLucidePlay from "~icons/lucide/play";
import IconLucidePause from "~icons/lucide/pause";
import IconLucideSkipForward from "~icons/lucide/skip-forward";
import IconLucideListMusic from "~icons/lucide/list-music";

const status = useStatusStore();
const media = useMediaStore();
const settings = useSettingsStore();
const themeStore = useThemeStore();
const { isPlaying, trackLoading } = storeToRefs(status);
const togetherEnabled = useTogetherEnabled();
const { active: togetherActive, joined, participants } = useTogetherPresence();
const showTogether = computed(
  () => togetherEnabled.value && togetherActive.value && settings.player.togetherAvatarsInBar,
);
/** 头像加入后叠合，容器宽度随成员数变化；文字随同一容器移动。 */
const avatarWidth = computed(() => {
  const count = Math.min(participants.value.length, 3);
  const size = 40;
  return showTogether.value
    ? `${size * (1 + (count - 1) * (joined.value ? 0.72 : 1)) + (joined.value ? 0 : (count - 1) * 6)}px`
    : `${size}px`;
});

// 上滑跟手开启全屏播放器（1:1 对齐 SPlayer-for-Android@70a5f861 drag-open 手势）
const { bindPointer, horizontalSwipeDirection } = useDragOpenPlayer();

// 横向滑动切歌：左滑下一首，右滑上一首
watch(horizontalSwipeDirection, (direction) => {
  if (direction === "left") void player.nextTrack(true);
  if (direction === "right") void player.prevTrack();
});

const guardClickAfterDrag = (e: MouseEvent): void => {
  bindPointer.onClick(e);
};

const openFullPlayer = (e: MouseEvent): void => {
  if (e.defaultPrevented) return;
  status.isPlayerExpanded = true;
};

const openFullQueue = (): void => {
  status.mobileQueueOpen = true;
};

const liquidGlassEnabled = computed(() => settings.appearance.advancedEffects);

const liquidGlassStyle = computed(() => {
  if (!liquidGlassEnabled.value) return undefined;
  const coverHex = themeStore.coverColor;
  if (!coverHex) return undefined;
  return {
    backgroundImage: `linear-gradient(100deg, ${coverHex}26 0%, ${coverHex}0c 46%, transparent 100%)`,
  };
});
</script>

<template>
  <div
    class="relative overflow-hidden flex items-center h-16 rounded-[18px] shadow-xl px-2.5 mx-2.5 gap-3 cursor-pointer transition-transform active:scale-95 touch-none"
    :class="
      liquidGlassEnabled
        ? 'liquid-glass-bar'
        : 'bg-surface-panel border border-solid border-primary/10'
    "
    :style="liquidGlassStyle"
    @pointerdown="bindPointer.onDown"
    @pointermove="bindPointer.onMove"
    @pointerup="bindPointer.onEnd"
    @pointercancel="bindPointer.onEnd"
    @click.capture="guardClickAfterDrag"
    @click="openFullPlayer"
  >
    <!-- 封面：一起听时替换为成员头像 -->
    <div
      class="together-bar-cover relative h-10 shrink-0"
      :class="showTogether ? 'rounded-[20px]' : 'rounded-full'"
      :style="{ '--together-avatar-size': '40px', width: avatarWidth }"
    >
      <div
        class="bar-cover-image absolute inset-y-0 left-0 w-10 rounded-full overflow-hidden bg-surface-variant shadow-md"
      >
        <SImg v-if="media.track" :src="media.track.cover" class="w-full h-full object-cover" />
        <div v-else class="w-full h-full flex items-center justify-center bg-primary/10">
          <IconLucideMusic class="text-primary/50 text-sm" />
        </div>
      </div>
      <TogetherAvatars
        class="bar-audience"
        :participants="participants"
        :joined="joined"
        :visible="showTogether"
      />
    </div>

    <!-- 标题和歌手 -->
    <div class="flex-1 min-w-0 flex flex-col justify-center">
      <div class="text-[14px] font-medium text-on-surface truncate">
        {{ media.track ? media.track.title : "SPlayer" }}
      </div>
      <div class="text-[11px] text-on-surface-variant/70 truncate mt-0.5">
        {{ media.track ? media.track.artists.map((a) => a.name).join(" / ") : "聆听好音乐" }}
      </div>
    </div>

    <!-- 控制按钮 -->
    <div class="flex items-center gap-1 shrink-0" v-on="playbackPointers">
      <SButton
        type="cover"
        variant="ghost"
        circle
        :size="36"
        :icon-size="20"
        :loading="trackLoading"
        class="text-on-surface"
        @click.stop="player.togglePlay()"
      >
        <template #icon>
          <IconLucidePause v-if="isPlaying" fill="currentColor" />
          <IconLucidePlay v-else fill="currentColor" class="ml-1" />
        </template>
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        :size="36"
        :icon-size="20"
        :disabled="!media.track"
        class="text-on-surface"
        @click.stop="player.nextTrack(true)"
      >
        <template #icon>
          <IconLucideSkipForward fill="currentColor" />
        </template>
      </SButton>
      <SButton
        type="cover"
        variant="ghost"
        circle
        :size="36"
        :icon-size="20"
        class="text-on-surface ml-1"
        @click.stop="openFullQueue"
      >
        <template #icon>
          <IconLucideListMusic />
        </template>
      </SButton>
    </div>
  </div>
</template>

<style scoped>
.liquid-glass-bar {
  background-color: rgb(var(--s-surface-panel) / 0.5);
  backdrop-filter: blur(20px) saturate(1.8);
  -webkit-backdrop-filter: blur(20px) saturate(1.8);
  box-shadow: 0 8px 28px rgb(0 0 0 / 0.26);
}
.together-bar-cover {
  transition: width var(--together-duration) var(--together-easing);
}
.bar-cover-image {
  transition:
    opacity var(--together-duration) var(--together-easing),
    transform var(--together-duration) var(--together-easing);
}
.bar-audience {
  position: absolute;
  inset: 0;
  opacity: 0;
  transform: scale(0.82);
  transform-origin: left center;
  pointer-events: none;
  transition:
    opacity var(--together-duration) var(--together-easing),
    transform var(--together-duration) var(--together-easing);
}
.has-together .bar-cover-image {
  opacity: 0;
  transform: scale(0.82);
}
.has-together .bar-audience {
  opacity: 1;
  transform: scale(1);
}
@media (prefers-reduced-motion: reduce) {
  .together-bar-cover,
  .bar-cover-image,
  .bar-audience {
    transition: none;
  }
}
</style>
