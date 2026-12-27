<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import PlayerTopBar from "../../shared/PlayerTopBar.vue";
import PlayerCover from "../../shared/PlayerCover.vue";
import PlayerLyric from "../../shared/PlayerLyric.vue";
import PlayerData from "./PlayerData.vue";
import PlayerBottomBar from "./PlayerBottomBar.vue";
import LyricActions from "../../shared/LyricActions.vue";
import QueuePanel from "../../shared/QueuePanel.vue";

const status = useStatusStore();
const media = useMediaStore();
const settings = useSettingsStore();
const { isPhoneLandscape } = useResponsiveLayout();
const { isPlaying, showLyric } = storeToRefs(status);

/** 加载中的歌曲使用队列当前项兜底 */
const displayTrack = computed(() => media.track ?? status.currentTrack);
const hasLyric = computed(() => media.parsedLyric.length > 0 || media.lyricLoading);
const coverWidth = computed(() => `${settings.player.coverLyricRatio * 100}%`);

/** 不看队列时封面是否居中 */
const centeredWithoutQueue = computed(
  () => !showLyric.value || (settings.player.autoCenterCover && !hasLyric.value),
);

const coverCentered = computed(() => !status.fullQueueOpen && centeredWithoutQueue.value);

const lyricVisible = computed(() => showLyric.value && hasLyric.value && !status.fullQueueOpen);

const toggleLyric = (): void => {
  if (status.fullQueueOpen) {
    status.fullQueueOpen = false;
    showLyric.value = true;
  } else {
    showLyric.value = !showLyric.value;
  }
};
</script>

<template>
  <PlayerTopBar>
    <template #left>
      <SButton
        type="cover"
        variant="ghost"
        circle
        :size="40"
        :disabled="!hasLyric"
        :class="lyricVisible ? 'opacity-100' : 'opacity-40'"
        @click="toggleLyric"
      >
        <template #icon><IconLucideTextQuote /></template>
      </SButton>
    </template>
  </PlayerTopBar>
  <div class="absolute top-14 inset-x-0 bottom-20" data-player-stage>
    <!-- 左侧封面与信息 -->
    <div
      class="absolute inset-y-0 left-0 flex items-center justify-center px-12 transition-transform duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
      :style="{
        width: coverWidth,
        transform: coverCentered
          ? 'translateX(calc(var(--page-zoom-100vw, 100vw) * 0.5 - 50%))'
          : undefined,
      }"
      data-player-cover-column
      :data-cover-centered="coverCentered ? 'true' : undefined"
    >
      <div class="relative w-[clamp(200px,85%,50vh)] -translate-y-[11vh]" data-player-cover-stack>
        <Transition name="scale-switch" mode="out-in">
          <div :key="displayTrack?.id">
            <PlayerCover
              class="w-full aspect-square rounded-[32px] shadow-[0_0_20px_10px_rgba(0,0,0,0.1)] [transition:transform_500ms_cubic-bezier(0.34,1.56,0.64,1),box-shadow_500ms_ease-out]"
              :class="isPlaying ? 'scale-100' : 'scale-90'"
            />
            <div class="absolute top-full left-0 w-full pt-6" data-player-track-info>
              <PlayerData :align="isPhoneLandscape ? 'center' : 'left'" />
            </div>
          </div>
        </Transition>
      </div>
    </div>
    <!-- 右侧歌词 -->
    <div
      class="group absolute inset-y-0 right-0 pr-20 flex flex-col transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)]"
      :class="
        coverCentered || status.fullQueueOpen ? 'opacity-0 pointer-events-none' : 'opacity-100'
      "
      :style="{ width: `calc(100% - ${coverWidth})` }"
      data-player-lyric-column
    >
      <PlayerLyric :visible="lyricVisible" />
      <LyricActions />
    </div>
    <!-- 播放队列 -->
    <div
      class="absolute inset-y-0 right-0 pl-4 py-6 flex items-center"
      :class="status.fullQueueOpen ? '' : 'pointer-events-none'"
      :style="{ width: `calc(100% - ${coverWidth})` }"
    >
      <Transition
        :enter-active-class="`transition-opacity duration-600 ease-[cubic-bezier(0.4,0,0.2,1)] ${centeredWithoutQueue ? 'delay-300' : ''}`"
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
