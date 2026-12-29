<script setup lang="ts">
import { AM_NAV_ITEMS, isAmNavActive } from "./amNav";
import { usePlaylistStore } from "@/stores/playlist";
import { useUserStore } from "@/stores/user";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import PlaylistCreateDialog from "@/components/modals/PlaylistCreateDialog.vue";
import type { ContentScope } from "@/types/collection";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideMicVocal from "~icons/lucide/mic-vocal";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideMusic from "~icons/lucide/music";
import IconLucideFolder from "~icons/lucide/folder";
import IconLucidePlus from "~icons/lucide/plus";

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const playlistStore = usePlaylistStore();
const userStore = useUserStore();
const { show: showSettings } = useSettingsDialog();

onMounted(() => {
  if (!playlistStore.initialized) playlistStore.load();
});

const createDialogOpen = ref(false);
const createMode = computed<ContentScope>(() => (userStore.isLoggedIn ? "online" : "local"));

const libraryLinks = computed(() => [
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
    icon: IconLucideDisc3,
    to: "/favorites?tab=album",
  },
  { key: "songs", label: t("am.library.songs"), icon: IconLucideMusic, to: "/liked" },
  { key: "local", label: t("am.library.local"), icon: IconLucideFolder, to: "/library" },
]);

const isLibraryLinkActive = (link: { to: string }): boolean => {
  const [path, query] = link.to.split("?");
  if (route.path !== path) return false;
  if (!query) return true;
  return route.fullPath.includes(query);
};

interface AmPlaylistLink {
  key: string;
  label: string;
  cover?: string;
}

const onlinePlaylists = computed<AmPlaylistLink[]>(() => [
  ...userStore.createdPlaylists.slice(1).map((pl) => ({
    key: `/collection/netease/playlist/${pl.id}`,
    label: pl.name,
    cover: pl.cover,
  })),
  ...userStore.subscribedPlaylists.map((pl) => ({
    key: `/collection/netease/playlist/${pl.id}`,
    label: pl.name,
    cover: pl.cover,
  })),
]);

const localPlaylists = computed<AmPlaylistLink[]>(() =>
  playlistStore.playlists.map((pl) => ({
    key: `/collection/local/playlist/${pl.id}`,
    label: pl.title,
    cover: pl.cover ?? undefined,
  })),
);

const sidebarPlaylists = computed(() =>
  (userStore.isLoggedIn ? onlinePlaylists.value : localPlaylists.value).slice(0, 40),
);

const go = (to: string): void => {
  if (route.fullPath !== to) router.push(to);
};
</script>

<template>
  <aside
    class="am-sidebar w-[236px] shrink-0 h-full flex flex-col border-r border-on-surface/8 bg-surface-panel/50 z-10"
  >
    <div
      class="flex-1 min-h-0 overflow-y-auto px-3 pb-4"
      :style="{ paddingTop: 'calc(var(--safe-area-top,0px) + 14px)' }"
    >
      <!-- 搜索入口 -->
      <button
        type="button"
        class="am-side-item"
        :class="{ 'is-active': route.path === '/search' }"
        @click="go('/search')"
      >
        <IconLucideSearch class="size-5 shrink-0" />
        <span class="truncate">{{ t("am.nav.search") }}</span>
      </button>

      <!-- 主导航 -->
      <div class="mt-2 flex flex-col gap-0.5">
        <button
          v-for="item in AM_NAV_ITEMS.slice(0, 3)"
          :key="item.path"
          type="button"
          class="am-side-item"
          :class="{ 'is-active': isAmNavActive(route.path, item.path) }"
          @click="go(item.path)"
        >
          <component :is="item.icon" class="size-5 shrink-0" />
          <span class="truncate">{{ t(item.labelKey) }}</span>
        </button>
      </div>

      <!-- 资料库分组 -->
      <div class="mt-5 mb-1.5 px-3 text-xs font-semibold text-on-surface-variant/60">
        {{ t("am.nav.library") }}
      </div>
      <div class="flex flex-col gap-0.5">
        <button
          v-for="link in libraryLinks"
          :key="link.key"
          type="button"
          class="am-side-item"
          :class="{ 'is-active': isLibraryLinkActive(link) }"
          @click="go(link.to)"
        >
          <component :is="link.icon" class="size-5 shrink-0" />
          <span class="truncate">{{ link.label }}</span>
        </button>
      </div>

      <!-- 歌单分组 -->
      <div
        class="mt-5 mb-1.5 px-3 flex items-center justify-between text-xs font-semibold text-on-surface-variant/60"
      >
        <span>{{ t("nav.playlists") }}</span>
        <button
          type="button"
          class="size-7 rounded-full inline-flex items-center justify-center bg-on-surface/8 text-on-surface-variant hover:bg-on-surface/15 border-none cursor-pointer"
          :aria-label="t('am.library.newPlaylist')"
          @click="createDialogOpen = true"
        >
          <IconLucidePlus class="size-4" />
        </button>
      </div>
      <div class="flex flex-col gap-0.5">
        <button
          v-for="pl in sidebarPlaylists"
          :key="pl.key"
          type="button"
          class="am-side-item !h-10 text-sm"
          :class="{ 'is-active': route.path === pl.key }"
          :title="pl.label"
          @click="go(pl.key)"
        >
          <SImg
            v-if="pl.cover"
            :src="pl.cover"
            :alt="pl.label"
            cache-type="list-covers"
            class="size-6 rounded shrink-0"
          />
          <IconLucideListMusic v-else class="size-4 shrink-0 text-on-surface-variant" />
          <span class="truncate">{{ pl.label }}</span>
        </button>
      </div>
    </div>
    <!-- 底部用户与设置 -->
    <div
      class="shrink-0 flex items-center justify-between px-4 py-3 border-t border-on-surface/8"
      :style="{ paddingBottom: 'calc(var(--safe-area-bottom,0px) + 12px)' }"
    >
      <NavUser />
      <SButton variant="ghost" circle :size="38" @click="showSettings">
        <template #icon><IconLucideSettings /></template>
      </SButton>
    </div>
    <PlaylistCreateDialog v-model:open="createDialogOpen" :mode="createMode" />
  </aside>
</template>

<style scoped>
.am-side-item {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  height: 42px;
  padding: 0 12px;
  border-radius: 10px;
  border: none;
  background: transparent;
  color: rgb(var(--s-on-surface) / 0.88);
  font-size: 14px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.am-side-item:hover {
  background-color: rgb(var(--s-on-surface) / 0.05);
}

.am-side-item.is-active {
  background-color: rgb(var(--s-primary) / 0.12);
  color: rgb(var(--s-primary));
  font-weight: 600;
}
</style>
