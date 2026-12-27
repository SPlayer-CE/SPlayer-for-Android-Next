<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import PlayerTopBar from "../../shared/PlayerTopBar.vue";
import PlayerLyric from "../../shared/PlayerLyric.vue";
import PlayerData from "./PlayerData.vue";
import PlayerBottomBar from "./PlayerBottomBar.vue";
import LyricActions from "../../shared/LyricActions.vue";
import QueuePanel from "../../shared/QueuePanel.vue";

const status = useStatusStore();
const media = useMediaStore();
const { isPhoneLandscape } = useResponsiveLayout();

const displayTrack = computed(() => media.track ?? status.currentTrack);
const hasLyric = computed(() => media.parsedLyric.length > 0 || media.lyricLoading);

/** 全屏歌词没有隐藏歌词的入口，歌词仅让位给播放队列 */
const lyricVisible = computed(() => hasLyric.value && !status.fullQueueOpen);
</script>

<template>
  <PlayerTopBar>
    <template v-if="isPhoneLandscape && displayTrack" #left>
      <div
        class="phone-full-lyric-top-meta absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center gap-2.5 min-w-0"
      >
        <div class="size-8 rounded-md overflow-hidden shrink-0 shadow-sm bg-cover/10">
          <SImg :src="displayTrack.cover" class="size-full object-cover" decoding="async" />
        </div>
        <PlayerData compact="lyric" />
      </div>
    </template>
  </PlayerTopBar>
  <div class="absolute top-14 inset-x-0 bottom-20" data-player-stage>
    <div
      class="group absolute inset-0 px-20 flex flex-col transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
      :class="status.fullQueueOpen ? 'opacity-0 pointer-events-none' : 'opacity-100'"
      data-player-full-lyric-column
    >
      <PlayerLyric :visible="lyricVisible">
        <template v-if="!isPhoneLandscape" #header>
          <div class="shrink-0 pt-2 pb-6">
            <PlayerData simple />
          </div>
        </template>
      </PlayerLyric>
      <LyricActions />
    </div>
    <!-- 播放队列 -->
    <div
      class="absolute inset-y-0 right-0 w-1/2 pl-4 py-6 flex items-center"
      :class="status.fullQueueOpen ? '' : 'pointer-events-none'"
    >
      <Transition
        enter-active-class="transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
        enter-from-class="opacity-0"
        leave-active-class="transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
        leave-to-class="opacity-0"
      >
        <div v-if="status.fullQueueOpen" class="w-full h-full">
          <QueuePanel @close="status.fullQueueOpen = false" />
        </div>
      </Transition>
    </div>
  </div>
  <PlayerBottomBar />
</template>
