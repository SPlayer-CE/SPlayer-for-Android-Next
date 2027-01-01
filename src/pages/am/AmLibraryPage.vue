<script setup lang="ts">
defineOptions({ name: "AmLibrary" });

import { useContinueListening } from "@/composables/home/useContinueListening";
import { useUserStore } from "@/stores/user";
import { useStatusStore } from "@/stores/status";
import { useHeartMode } from "@/composables/useHeartMode";
import PlaylistCreateDialog from "@/components/modals/PlaylistCreateDialog.vue";
import type { ContentScope } from "@/types/collection";
import * as player from "@/core/player";
import { useThrottleFn } from "@vueuse/core";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideMicVocal from "~icons/lucide/mic-vocal";
import IconLucideLayers from "~icons/lucide/layers";
import IconLucideMusic from "~icons/lucide/music";
import IconLucideHardDrive from "~icons/lucide/hard-drive";
import IconLucideListPlus from "~icons/lucide/list-plus";
import IconLucideChevronRight from "~icons/lucide/chevron-right";
import IconSpHeartMode from "~icons/sp/heart-mode";

const { t } = useI18n();
const router = useRouter();
const userStore = useUserStore();
const status = useStatusStore();
const { enterHeartMode } = useHeartMode();
const { items: continueItems, load: loadContinue } = useContinueListening();

onMounted(() => {
  void loadContinue();
});

const createDialogOpen = ref(false);
const createMode = computed<ContentScope>(() => (userStore.isLoggedIn ? "online" : "local"));

/** 心动模式：一键开启或退出 */
const toggleHeartMode = useThrottleFn((): void => {
  if (status.heartMode) player.exitHeartMode();
  else void enterHeartMode();
}, 800);

const entries = computed(() => [
  {
    key: "playlists",
    label: t("am.library.playlists"),
    icon: IconLucideListMusic,
    to: "/playlists",
  },
  {
    key: "artists",
    label: t("am.library.artists"),
    icon: IconLucideMicVocal,
    to: "/favorites?tab=artist",
  },
  {
    key: "albums",
    label: t("am.library.albums"),
    icon: IconLucideLayers,
    to: "/favorites?tab=album",
  },
  { key: "songs", label: t("am.library.songs"), icon: IconLucideMusic, to: "/liked" },
  { key: "local", label: t("am.library.local"), icon: IconLucideHardDrive, to: "/library" },
]);

const go = (to: string): void => {
  router.push(to);
};

const artistNames = (artists?: { name: string }[]): string =>
  (artists ?? []).map((a) => a.name).join(" / ");
</script>

<template>
  <div class="am-flow-page">
    <AmPageHeader :title="t('am.nav.library')">
      <template #actions>
        <button
          type="button"
          class="size-11 rounded-full inline-flex items-center justify-center bg-on-surface/8 text-on-surface border-none cursor-pointer active:bg-on-surface/16"
          :aria-label="t('am.library.newPlaylist')"
          @click="createDialogOpen = true"
        >
          <IconLucideListPlus class="size-5" />
        </button>
      </template>
    </AmPageHeader>

    <!-- 资料库纵向入口列表 -->
    <div class="px-5 mb-8">
      <div
        class="flex items-center border-b border-b-solid border-on-surface/10 cursor-pointer active:opacity-60 transition-opacity"
        style="height: 58px"
        @click="toggleHeartMode"
      >
        <IconSpHeartMode
          class="size-6 shrink-0 mr-5"
          :class="status.heartMode ? 'text-primary' : 'text-on-surface'"
        />
        <span class="flex-1 text-lg" :class="status.heartMode ? 'text-primary' : 'text-on-surface'">
          {{ t("home.quickActions.heartMode.title") }}
        </span>
        <IconLucideChevronRight class="size-4 text-on-surface-variant/50" />
      </div>
      <div
        v-for="item in entries"
        :key="item.key"
        class="flex items-center border-b border-b-solid border-on-surface/10 cursor-pointer active:opacity-60 transition-opacity"
        style="height: 58px"
        @click="go(item.to)"
      >
        <component :is="item.icon" class="size-6 shrink-0 text-on-surface mr-5" />
        <span class="flex-1 text-lg text-on-surface">{{ item.label }}</span>
      </div>
    </div>

    <!-- 最近添加：双列封面网格 -->
    <section class="px-5">
      <h2 class="text-xl font-bold text-on-surface mb-4">{{ t("am.library.recentAdded") }}</h2>
      <div v-if="continueItems.length > 0" class="grid grid-cols-2 gap-x-4 gap-y-5">
        <button
          v-for="item in continueItems.slice(0, 8)"
          :key="`${item.track.source}:${item.track.id}`"
          type="button"
          class="border-none bg-transparent p-0 text-left cursor-pointer min-w-0"
          @click="player.playNow(item.track)"
        >
          <SImg
            :src="item.track.cover"
            :alt="item.track.title"
            cache-type="list-covers"
            class="aspect-square w-full rounded-xl mb-2 bg-on-surface/6"
          />
          <div class="truncate text-[15px] text-on-surface leading-snug">
            {{ item.track.title }}
          </div>
          <div class="truncate text-sm text-on-surface-variant/80 mt-0.5">
            {{ artistNames(item.track.artists) }}
          </div>
        </button>
      </div>
      <div v-else class="py-10 text-center text-sm text-on-surface-variant/50">
        {{ t("am.home.emptyRecent") }}
      </div>
    </section>

    <PlaylistCreateDialog v-model:open="createDialogOpen" :mode="createMode" />
  </div>
</template>
