<script setup lang="ts">
defineOptions({ name: "Liked" });

import type { PlaybackContext, Track } from "@shared/types/player";
import type { ContentScope } from "@/types/collection";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { useLibraryStore } from "@/stores/library";
import { useUserStore } from "@/stores/user";
import { useStatusStore } from "@/stores/status";
import SongList from "@/components/list/SongList.vue";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import * as player from "@/core/player";
import IconLucideListChecks from "~icons/lucide/list-checks";
import IconLucideRefreshCw from "~icons/lucide/refresh-cw";
import IconLucideSearch from "~icons/lucide/search";

const { t } = useI18n();
const library = useLibraryStore();
const user = useUserStore();
const status = useStatusStore();
const { useMobileLayout } = useResponsiveLayout();

/** 当前 tab */
const tab = computed({
  get: () => status.likedPageTab,
  set: (v: ContentScope) => (status.likedPageTab = v),
});

const tabs = computed(() => [
  { key: "local", label: t("liked.tabs.local") },
  { key: "online", label: t("liked.tabs.online") },
]);

const searchQuery = ref("");

/** 本地喜欢列表 */
const localTracks = computed<Track[]>(() => {
  const byId = new Map<string, Track>(library.tracks.map((track) => [track.id, track]));
  const list: Track[] = [];
  for (const id of library.likedOrderedIds) {
    const track = byId.get(id);
    if (track) list.push(track);
  }
  return list;
});

watch(
  () => [tab.value, user.isLoggedIn, user.likedPlaylistId, user.likedSongIds.size] as const,
  ([nextTab, loggedIn, plId]) => {
    if (nextTab !== "online" || !loggedIn) return;
    user.ensureLikedPlaylist();
    if (!plId && user.playlists.length === 0 && user.profile?.userId) {
      user.loadContent(user.profile.userId);
    }
  },
  { immediate: true },
);

/** 当前 tab 的曲目 */
const currentTracks = computed<Track[]>(() =>
  tab.value === "local" ? localTracks.value : user.likedPlaylistTracks,
);

const playbackContext = computed<PlaybackContext | undefined>(() => {
  if (tab.value === "local") {
    return {
      originId: "liked",
      originType: "page",
      originName: t("liked.title"),
    };
  }
  if (!user.likedPlaylistId) return undefined;
  return {
    provider: "netease",
    originId: user.likedPlaylistId,
    originType: "playlist",
    originName: t("liked.title"),
  };
});

const handlePlayAll = (): void => {
  if (currentTracks.value.length === 0) return;
  player.playFrom(currentTracks.value, 0, playbackContext.value);
};

onMounted(() => {
  if (!library.initialized)
    library.load().catch((err) => console.warn("[Liked] library load failed:", err));
});

const songListRef = shallowRef<InstanceType<typeof SongList> | null>(null);

/** 更多菜单 */
const moreMenuItems = computed<DropdownMenuItem[]>(() => {
  const items: DropdownMenuItem[] = [];
  if (tab.value === "online") {
    items.push({
      key: "refresh",
      label: t("common.refreshCache"),
      icon: markRaw(IconLucideRefreshCw),
    });
  }
  items.push({
    key: "batch",
    label: t("songList.batch.manage"),
    icon: markRaw(IconLucideListChecks),
  });
  return items;
});

const handleMoreMenu = (key: string): void => {
  if (key === "refresh") {
    user.ensureLikedPlaylist(true);
  } else if (key === "batch") {
    songListRef.value?.enterBatch();
  }
};
</script>

<template>
  <div class="flex flex-col h-full">
    <!-- 顶栏 -->
    <div class="shrink-0 pb-2 modern-page-head" :class="useMobileLayout ? 'px-4' : 'px-5'">
      <div
        class="flex items-center justify-between"
        :class="[useMobileLayout ? 'mt-1 mb-3' : 'mt-2 mb-4']"
      >
        <div class="flex items-baseline gap-4">
          <h1
            class="font-bold text-on-surface text-balance"
            :class="useMobileLayout ? 'text-2xl' : 'text-3xl'"
          >
            {{ t("liked.title") }}
          </h1>
          <span
            v-if="currentTracks.length > 0"
            class="text-sm text-on-surface-variant/50 flex items-center gap-1 modern-page-chip"
          >
            <IconLucideMusic class="size-3.5" />
            {{ t("common.totalSongs", { count: currentTracks.length }) }}
          </span>
        </div>
      </div>
      <div
        class="flex items-center gap-3 modern-page-toolbar"
        :class="useMobileLayout ? 'flex-wrap' : 'justify-between gap-4'"
      >
        <div class="flex items-center gap-2">
          <SButton
            type="primary"
            variant="secondary"
            round
            :disabled="currentTracks.length === 0"
            @click="handlePlayAll"
          >
            <template #icon>
              <IconLucidePlay />
            </template>
            {{ t("common.playAll") }}
          </SButton>
          <SDropdownMenu :items="moreMenuItems" align="start" @select="handleMoreMenu">
            <template #trigger>
              <SButton variant="secondary" circle>
                <template #icon>
                  <IconLucideEllipsis />
                </template>
              </SButton>
            </template>
          </SDropdownMenu>
        </div>
        <div class="flex items-center gap-3" :class="useMobileLayout ? 'w-full' : ''">
          <div
            class="relative h-9 shrink-0 modern-page-search"
            :class="useMobileLayout ? 'flex-1 min-w-0' : 'w-40'"
          >
            <SInput
              v-model="searchQuery"
              :placeholder="t('common.search')"
              clearable
              round
              class="absolute right-0 top-0 w-40 focus-within:w-56 focus-within:z-10 focus-within:backdrop-blur-lg focus-within:bg-surface/80 focus-within:shadow-lg"
              data-search-input
            >
              <template #prefix>
                <IconLucideSearch class="size-4 text-on-surface-variant/40 shrink-0" />
              </template>
            </SInput>
          </div>
          <div class="modern-page-tabs" :class="useMobileLayout ? 'w-40' : 'w-48'">
            <STabs v-model="tab" :tabs="tabs" type="segment" round />
          </div>
        </div>
      </div>
    </div>
    <!-- 列表 -->
    <Transition name="fade" mode="out-in" :duration="150">
      <!-- 本地 tab -->
      <div v-if="tab === 'local' && localTracks.length > 0" key="local-list" class="flex-1 min-h-0">
        <SongList
          ref="songListRef"
          :items="localTracks"
          :search-query="searchQuery"
          :show-size="false"
          :scroll-key="tab"
          source="local"
          sort-key="liked.local"
          enable-sort
        />
      </div>
      <div
        v-else-if="tab === 'local'"
        key="local-empty"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/50 modern-empty">
          <IconMaterialSymbolsFavoriteOutlineRounded class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("liked.empty.local") }}</div>
        </div>
      </div>
      <!-- 在线 tab -->
      <div
        v-else-if="tab === 'online' && !user.isLoggedIn"
        key="online-login"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/50 modern-empty">
          <IconMaterialSymbolsFavoriteOutlineRounded class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("liked.needLogin") }}</div>
        </div>
      </div>
      <div
        v-else-if="tab === 'online' && user.likedPlaylistTracks.length > 0"
        key="online-list"
        class="flex-1 min-h-0"
      >
        <SongList
          ref="songListRef"
          :items="user.likedPlaylistTracks"
          :search-query="searchQuery"
          :scroll-key="tab"
          source="netease"
          :collection-id="user.likedPlaylistId ?? undefined"
          :playback-context="playbackContext"
          collection-type="playlist"
          sort-key="liked.online"
          enable-sort
        />
      </div>
      <div
        v-else-if="
          tab === 'online' &&
          (user.likedPlaylistLoading || (user.contentLoading && !user.likedPlaylistId))
        "
        key="online-loading"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/60">
          <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
          <div class="text-sm">{{ t("common.loading") }}</div>
        </div>
      </div>
      <div v-else key="online-empty" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50 modern-empty">
          <IconMaterialSymbolsFavoriteOutlineRounded class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("liked.empty.online") }}</div>
        </div>
      </div>
    </Transition>
  </div>
</template>
