<script setup lang="ts">
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { setPlayerExpanded } from "@/services/playerTransition";
import * as player from "@/core/player";
import { getValidArtists } from "@shared/utils/track";
import { playbackPointers } from "@/components/player/playbackPointers";
import IconSpAmPlay from "~icons/sp/am-play";
import IconSpAmPause from "~icons/sp/am-pause";
import IconSpAmForward from "~icons/sp/am-forward";

const media = useMediaStore();
const status = useStatusStore();
const { isPlaying, isLoading } = storeToRefs(status);

const track = computed(() => media.track ?? status.currentTrack);
const artistText = computed(() =>
  getValidArtists(track.value?.artists)
    .map((a) => a.name)
    .join(" / "),
);

const expand = (): void => {
  setPlayerExpanded(true);
};
</script>

<template>
  <Teleport to="#app">
    <div v-if="track" class="am-mini-bar" v-on="playbackPointers">
      <div
        class="flex items-center flex-1 min-w-0 gap-2.5 pl-2 py-1 cursor-pointer"
        @click="expand"
      >
        <SImg
          :src="track.cover"
          :alt="track.title"
          cache-type="list-covers"
          class="size-10 rounded-lg shrink-0"
        />
        <div class="flex flex-col min-w-0 leading-tight">
          <span class="truncate text-[15px] font-semibold text-on-surface">{{ track.title }}</span>
          <span class="truncate text-xs text-on-surface-variant mt-0.5">{{ artistText }}</span>
        </div>
      </div>
      <div class="flex items-center gap-0.5 pr-2.5 shrink-0 text-on-surface">
        <button
          type="button"
          class="size-11 inline-flex items-center justify-center rounded-full border-none bg-transparent text-on-surface cursor-pointer active:bg-on-surface/10"
          :aria-label="isPlaying ? 'Pause' : 'Play'"
          @click.stop="player.togglePlay()"
        >
          <SLoading v-if="isLoading" class="size-5" />
          <IconSpAmPause v-else-if="isPlaying" class="size-6.5" />
          <IconSpAmPlay v-else class="size-6.5" />
        </button>
        <button
          type="button"
          class="size-11 inline-flex items-center justify-center rounded-full border-none bg-transparent text-on-surface cursor-pointer active:bg-on-surface/10"
          aria-label="Next"
          @click.stop="player.nextTrack()"
        >
          <IconSpAmForward class="size-6.5" />
        </button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.am-mini-bar {
  position: fixed;
  left: 16px;
  right: 16px;
  /* 底部标签胶囊：bottom 10 + 高 62 + 间距 8 = 80px */
  bottom: calc(var(--safe-area-bottom, 0px) + 80px);
  z-index: 50;
  height: 58px;
  display: flex;
  align-items: center;
  border-radius: 9999px;
  background-color: var(--am-capsule-bg, rgb(var(--s-surface-panel) / 0.88));
  backdrop-filter: blur(26px) saturate(1.6);
  -webkit-backdrop-filter: blur(26px) saturate(1.6);
  box-shadow:
    0 8px 26px rgb(0 0 0 / 0.18),
    inset 0 1px 0 rgb(255 255 255 / 0.08);
  transform: translateY(var(--android-keyboard-offset, 0px));
  transition: transform 0.2s ease;
}
</style>
