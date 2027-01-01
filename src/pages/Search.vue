<script setup lang="ts">
defineOptions({ name: "SearchPage" });

import type { Ref } from "vue";
import NavSearch from "@/components/layout/NavSearch.vue";
import type { PlaybackContext, Track } from "@shared/types/player";
import { ALL_PLATFORMS, PLATFORM_SHORT_NAME, type Platform } from "@shared/types/platform";
import type { CoverItem } from "@/types/artist";
import { searchSongs, searchAlbums, searchArtists, searchPlaylists } from "@/apis/search";
import SongList from "@/components/list/SongList.vue";
import CoverList from "@/components/list/CoverList.vue";
import AmSearchHome from "@/components/am/AmSearchHome.vue";
import { useStatusStore } from "@/stores/status";
import { useDataStore } from "@/stores/data";
import { useAmUi } from "@/composables/useAmUi";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { getErrorMessage } from "@/utils/errors";
import { navigateToAlbum, navigateToArtist, navigateToPlaylist } from "@/utils/navigate";

const { useMobileLayout } = useResponsiveLayout();
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const status = useStatusStore();
const data = useDataStore();
const amUiEnabled = useAmUi();
const landscapeTools = inject<Ref<HTMLElement | null>>("landscapeTools");

type TabKey = "songs" | "albums" | "artists" | "playlists";

const TAB_KEYS: readonly TabKey[] = ["songs", "albums", "artists", "playlists"];

const PAGE_SIZE = 50;

/** 当前生效的 tab */
const activeTab = ref<TabKey>("songs");

/** 当前生效的关键词 */
const keyword = ref("");

const tabs = computed(() => [
  { key: "songs", label: t("search.tabs.songs") },
  { key: "albums", label: t("search.tabs.albums") },
  { key: "artists", label: t("search.tabs.artists") },
  { key: "playlists", label: t("search.tabs.playlists") },
]);

const platformTabs = ALL_PLATFORMS.map((key) => ({ key, label: PLATFORM_SHORT_NAME[key] }));

interface TabState<T> {
  items: T[];
  total: number;
  hasMore: boolean;
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
}

const createState = <T,>(): TabState<T> => ({
  items: [],
  total: 0,
  hasMore: false,
  loaded: false,
  loading: false,
  loadingMore: false,
});

const states = reactive({
  songs: createState<Track>(),
  albums: createState<CoverItem>(),
  artists: createState<CoverItem>(),
  playlists: createState<CoverItem>(),
});

const error = ref("");

/** 派发到 apis 层的统一调用 */
const fetchers = {
  songs: searchSongs,
  albums: searchAlbums,
  artists: searchArtists,
  playlists: searchPlaylists,
} as const;

/**
 * 拉取指定 tab
 * @param tab - 要拉取的 tab
 * @param append - 是否追加下一页
 */
const fetchTab = async (tab: TabKey, append: boolean): Promise<void> => {
  if (!keyword.value) return;
  const state = states[tab];
  if (append) {
    if (!state.loaded || state.loadingMore || !state.hasMore) return;
    state.loadingMore = true;
  } else {
    if (state.loading) return;
    state.loading = true;
  }
  error.value = "";
  try {
    const offset = append ? state.items.length : 0;
    const result = await (fetchers[tab] as typeof searchSongs)(
      status.searchPlatform,
      keyword.value,
      offset,
      PAGE_SIZE,
    );
    const items = result.items.map((item) => markRaw(item));
    if (append) {
      (state.items as Track[]).push(...(items as Track[]));
    } else {
      state.items = items as Track[];
    }
    state.total = result.total;
    state.hasMore = result.hasMore;
    state.loaded = true;
  } catch (err) {
    error.value = getErrorMessage(err, t("errors.UNKNOWN"));
  } finally {
    state.loading = false;
    state.loadingMore = false;
  }
};

const resetStates = (): void => {
  (Object.keys(states) as TabKey[]).forEach((tab) => {
    states[tab].items = [];
    states[tab].total = 0;
    states[tab].hasMore = false;
    states[tab].loaded = false;
    states[tab].loading = false;
    states[tab].loadingMore = false;
  });
  error.value = "";
};

let lastLoadedKeyword = "";
let lastLoadedPlatform = status.searchPlatform;

/** 仅在当前处于搜索路由时同步路由参数，避免离开到其他页面时因 query 为空而误清空状态 */
const syncFromRoute = (): void => {
  if (route.name !== "search") return;
  const q = typeof route.query.q === "string" ? route.query.q.trim() : "";
  const tab =
    typeof route.query.tab === "string" && (TAB_KEYS as readonly string[]).includes(route.query.tab)
      ? (route.query.tab as TabKey)
      : "songs";

  activeTab.value = tab;
  keyword.value = q;

  const keywordChanged = q !== lastLoadedKeyword;
  const platformChanged = status.searchPlatform !== lastLoadedPlatform;

  if (keywordChanged || platformChanged) {
    lastLoadedKeyword = q;
    lastLoadedPlatform = status.searchPlatform;
    resetStates();
    if (q) fetchTab(tab, false);
  } else if (q && !states[tab].loaded) {
    fetchTab(tab, false);
  }
};

watch(() => [route.name, route.query.q, route.query.tab, status.searchPlatform], syncFromRoute, {
  immediate: true,
});

const onTabSwitch = (key: string): void => {
  router.replace({ query: { ...route.query, tab: key } });
};

const onPlatformSwitch = (key: string): void => {
  status.searchPlatform = key as Platform;
};

/** AM 结果页搜索框草稿 */
const amInputQuery = ref("");
watch(
  keyword,
  (kw) => {
    amInputQuery.value = kw;
  },
  { immediate: true },
);

/** 提交 AM 结果页关键词修改 */
const submitAmSearch = (): void => {
  const word = amInputQuery.value.trim();
  if (!word) return;
  data.addSearchHistory(word);
  router.replace({ name: "search", query: { q: word } });
};

/** 失败后重试加载当前 tab */
const onRetry = (): void => {
  error.value = "";
  fetchTab(activeTab.value, false);
};

/** 滚动触底加载下一页 */
const onReachBottom = (tab: TabKey): void => {
  fetchTab(tab, true);
};

/** 当前 tab 首屏加载中 */
const isInitialLoading = computed(() => {
  const state = states[activeTab.value];
  return state.loading && !state.loaded;
});

/** 当前 tab 已加载且为空 */
const isEmptyResult = computed(() => {
  const state = states[activeTab.value];
  return state.loaded && state.items.length === 0;
});

/** 搜索页播放来源上下文 */
const playbackContext = computed<PlaybackContext>(() => ({
  provider: status.searchPlatform,
  originId: `search:${status.searchPlatform}:${keyword.value}`,
  originType: "page",
  originName: keyword.value ? `${t("search.title")}: ${keyword.value}` : t("search.title"),
}));
</script>

<template>
  <AmSearchHome v-if="amUiEnabled && !keyword" />
  <div v-else class="flex flex-col h-full" :class="{ 'am-search-results': amUiEnabled }">
    <!-- 顶栏（AM 界面不使用横屏 Teleport 容器，统一走内联工具栏） -->
    <Teleport v-if="!amUiEnabled && landscapeTools && route.name === 'search'" :to="landscapeTools">
      <div
        class="landscape-search flex items-center gap-1.5"
        :class="{ 'use-menu': locale !== 'zh-CN' }"
      >
        <NavSearch wide landscape :keyword="keyword" />
        <div class="search-categories">
          <STabs
            :model-value="activeTab"
            :tabs="tabs"
            justify-content="space-between"
            @update:model-value="onTabSwitch"
          />
        </div>
        <div class="search-category-menu">
          <SDropdownMenu :items="tabs" @select="onTabSwitch">
            <template #trigger>
              <button class="search-filter" type="button">
                {{ t(`search.tabs.${activeTab}`) }}
                <IconLucideChevronDown class="size-4" />
              </button>
            </template>
          </SDropdownMenu>
        </div>
        <SDropdownMenu :items="platformTabs" align="end" @select="onPlatformSwitch">
          <template #trigger>
            <button class="search-filter" type="button">
              {{ PLATFORM_SHORT_NAME[status.searchPlatform] }}
              <IconLucideChevronDown class="size-4" />
            </button>
          </template>
        </SDropdownMenu>
      </div>
    </Teleport>
    <!-- AM 结果页工具栏 -->
    <div v-if="amUiEnabled" class="shrink-0 px-4 pb-2 pt-1">
      <div class="flex items-center gap-2.5 mb-3">
        <div class="flex-1 min-w-0">
          <SInput
            v-model="amInputQuery"
            round
            clearable
            class="am-topbar-search w-full h-11"
            :placeholder="t('am.search.placeholder')"
            @keydown.enter="submitAmSearch"
          >
            <template #prefix>
              <IconLucideSearch class="size-4 text-on-surface-variant/60 shrink-0" />
            </template>
          </SInput>
        </div>
        <SDropdownMenu
          :items="platformTabs.map((p) => ({ key: p.key, label: p.label }))"
          align="end"
          @select="onPlatformSwitch"
        >
          <template #trigger>
            <button class="search-filter shrink-0" type="button">
              {{ PLATFORM_SHORT_NAME[status.searchPlatform] }}
              <IconLucideChevronDown class="size-4" />
            </button>
          </template>
        </SDropdownMenu>
      </div>
      <STabs :model-value="activeTab" :tabs="tabs" @update:model-value="onTabSwitch" />
    </div>
    <div
      v-else-if="!amUiEnabled && !(landscapeTools && route.name === 'search')"
      class="shrink-0 px-5 pb-2 modern-page-head"
    >
      <div class="mt-2 mb-4 flex items-end justify-between gap-4 modern-page-toolbar">
        <h1 class="min-w-0 flex items-baseline pr-3">
          <span
            class="min-w-0 truncate font-bold text-on-surface"
            :class="useMobileLayout ? 'text-2xl' : 'text-3xl'"
          >
            {{ keyword || t("search.title") }}
          </span>
          <span
            v-if="keyword"
            class="ml-2 shrink-0 whitespace-nowrap font-medium text-lg text-on-surface-variant/60"
          >
            {{ t("search.titleSuffix") }}
          </span>
        </h1>
        <!-- 平台切换 -->
        <div class="shrink-0 w-40 modern-page-tabs">
          <STabs
            :model-value="status.searchPlatform"
            :tabs="platformTabs"
            type="segment"
            round
            @update:model-value="onPlatformSwitch"
          />
        </div>
      </div>
      <STabs :model-value="activeTab" :tabs="tabs" @update:model-value="onTabSwitch" />
    </div>
    <!-- 空关键词 -->
    <div v-if="!keyword" class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60 modern-empty">
        <IconLucideSearch class="size-14 mx-auto mb-4 opacity-30" />
        <div class="text-sm">{{ t("search.emptyKeyword") }}</div>
      </div>
    </div>
    <!-- 错误态 -->
    <div v-else-if="error" class="flex-1 flex items-center justify-center px-6">
      <div class="text-center flex flex-col items-center modern-empty">
        <div class="text-red-500/85 mb-4">
          <IconLucideTriangleAlert class="size-14 mx-auto mb-3 opacity-50" />
          <div class="text-sm font-medium mb-1">{{ t("search.errorTitle") }}</div>
          <div class="text-xs opacity-80 break-all max-w-xs">{{ error }}</div>
        </div>
        <SButton
          variant="secondary"
          size="small"
          :loading="states[activeTab].loading"
          @click="onRetry"
        >
          <template #icon>
            <IconLucideRotateCw class="size-3.5" />
          </template>
          {{ t("common.retry") }}
        </SButton>
      </div>
    </div>
    <!-- 首次加载 -->
    <div v-else-if="isInitialLoading" class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
        <div class="text-sm">{{ t("common.loading") }}</div>
      </div>
    </div>
    <!-- 无结果 -->
    <div v-else-if="isEmptyResult" class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60 modern-empty">
        <IconLucideSearchX class="size-14 mx-auto mb-4 opacity-30" />
        <div class="text-sm mb-1">{{ t("search.noResults") }}</div>
        <div class="text-xs opacity-70">{{ t("search.noResultsHint") }}</div>
      </div>
    </div>
    <!-- 各 tab 内容 -->
    <div v-else class="flex-1 min-h-0">
      <SongList
        v-if="activeTab === 'songs'"
        :items="states.songs.items"
        :source="status.searchPlatform"
        :playback-context="playbackContext"
        :show-size="false"
        :has-more="states.songs.hasMore"
        :loading-more="states.songs.loadingMore"
        @reach-bottom="onReachBottom('songs')"
      />
      <CoverList
        v-else-if="activeTab === 'albums'"
        :items="states.albums.items"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        :has-more="states.albums.hasMore"
        :loading-more="states.albums.loadingMore"
        @click="
          (item) => navigateToAlbum(item.title, { source: status.searchPlatform, albumId: item.id })
        "
        @reach-bottom="onReachBottom('albums')"
      />
      <CoverList
        v-else-if="activeTab === 'artists'"
        :items="states.artists.items"
        type="artist"
        :min-size="120"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        :has-more="states.artists.hasMore"
        :loading-more="states.artists.loadingMore"
        @click="
          (item) =>
            navigateToArtist(item.title, { source: status.searchPlatform, artistId: item.id })
        "
        @reach-bottom="onReachBottom('artists')"
      />
      <CoverList
        v-else
        :items="states.playlists.items"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        :has-more="states.playlists.hasMore"
        :loading-more="states.playlists.loadingMore"
        @click="
          (item) => navigateToPlaylist(item.id, { source: status.searchPlatform, name: item.title })
        "
        @reach-bottom="onReachBottom('playlists')"
      />
    </div>
  </div>
</template>

<style scoped>
.search-categories {
  width: 196px;
}
.search-categories :deep([role="tab"]) {
  height: 40px;
  padding: 0 8px;
}
.search-category-menu {
  display: none;
}
.search-filter {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 42px;
  padding: 0 9px;
  appearance: none;
  border: 0;
  border-radius: 24px;
  cursor: pointer;
  font-size: 13px;
  background: rgb(var(--s-on-surface) / 0.07);
  white-space: nowrap;
}
.search-filter:active {
  background: rgb(var(--s-primary) / 0.16);
}
.use-menu .search-categories {
  display: none;
}
.use-menu .search-category-menu {
  display: flex;
}
@container landscape-tools (max-width: 394px) {
  .search-categories {
    display: none;
  }
  .search-category-menu {
    display: flex;
  }
}
@container landscape-tools (max-width: 245px) {
  .search-filter {
    padding: 0 6px;
  }
  .search-filter svg {
    display: none;
  }
}
</style>
