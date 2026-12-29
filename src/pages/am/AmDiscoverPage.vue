<script setup lang="ts">
defineOptions({ name: "AmDiscover" });

import type { CoverItem } from "@/types/artist";
import { useHomeDiscover } from "@/composables/home/useHomeDiscover";
import { navigateToPlaylist, navigateToAlbum } from "@/utils/navigate";

const { t } = useI18n();
const { recommendPlaylists, radarPlaylists, newAlbums, load: loadDiscover } = useHomeDiscover();

onMounted(() => {
  void loadDiscover();
});

const openPlaylist = (item: CoverItem): void => {
  navigateToPlaylist(item.id, { source: "netease", name: item.title });
};

const openAlbum = (item: CoverItem): void => {
  navigateToAlbum(item.title, { source: "netease", albumId: item.id });
};
</script>

<template>
  <div class="am-flow-page">
    <AmPageHeader :title="t('am.nav.discover')" />

    <!-- 顶部精选大横幅横滑（封面铺满 + 左下标题副标题） -->
    <section v-if="recommendPlaylists.length > 0" class="mb-8">
      <div class="am-h-scroll px-5 gap-3.5 pb-1">
        <button
          v-for="item in recommendPlaylists.slice(0, 8)"
          :key="item.id"
          type="button"
          class="w-[calc(100vw-72px)] max-w-[460px] shrink-0 border-none bg-transparent p-0 text-left cursor-pointer"
          @click="openPlaylist(item)"
        >
          <div
            class="relative aspect-[2.05/1] w-full rounded-xl overflow-hidden bg-on-surface/8 shadow-md"
          >
            <SImg :src="item.cover" :alt="item.title" cache-type="list-covers" class="size-full" />
            <div
              class="absolute inset-x-0 bottom-0 p-4 pt-14 pointer-events-none"
              style="
                background: linear-gradient(
                  to top,
                  rgb(0 0 0 / 0.75) 0%,
                  rgb(0 0 0 / 0.25) 55%,
                  transparent 100%
                );
              "
            >
              <div class="truncate text-xs text-white/80 mb-1">
                {{ t("am.home.featuredTag") }}
              </div>
              <div class="truncate text-lg font-bold text-white leading-snug">
                {{ item.title }}
              </div>
              <div v-if="item.subtitle" class="truncate text-xs text-white/75 mt-1">
                {{ item.subtitle }}
              </div>
            </div>
          </div>
        </button>
      </div>
    </section>

    <!-- 新碟上架：一屏约 2.5 张封面卡，下方标题+副标题两行 -->
    <section v-if="newAlbums.length > 0" class="mb-8">
      <div class="px-5 mb-3">
        <h2 class="text-xl font-bold text-on-surface">{{ t("am.discover.newAlbums") }}</h2>
        <p class="text-xs text-on-surface-variant mt-0.5">{{ t("am.discover.newAlbumsSub") }}</p>
      </div>
      <div class="am-h-scroll px-5 gap-3.5 pb-1">
        <button
          v-for="item in newAlbums"
          :key="item.id"
          type="button"
          class="w-[39vw] max-w-[200px] shrink-0 border-none bg-transparent p-0 text-left cursor-pointer"
          @click="openAlbum(item)"
        >
          <SImg
            :src="item.cover"
            :alt="item.title"
            cache-type="list-covers"
            class="aspect-square w-full rounded-xl mb-2.5 bg-on-surface/6"
          />
          <div class="truncate text-[15px] text-on-surface leading-snug">{{ item.title }}</div>
          <div class="truncate text-sm text-on-surface-variant/80 mt-0.5">{{ item.subtitle }}</div>
        </button>
      </div>
    </section>

    <!-- 专属歌单推荐 -->
    <section v-if="recommendPlaylists.length > 0" class="mb-8">
      <div class="px-5 mb-3">
        <h2 class="text-xl font-bold text-on-surface">{{ t("am.discover.playlists") }}</h2>
        <p class="text-xs text-on-surface-variant mt-0.5">{{ t("am.discover.playlistsSub") }}</p>
      </div>
      <div class="am-h-scroll px-5 gap-3.5 pb-1">
        <button
          v-for="item in recommendPlaylists"
          :key="item.id"
          type="button"
          class="w-[36vw] max-w-[180px] shrink-0 border-none bg-transparent p-0 text-left cursor-pointer"
          @click="openPlaylist(item)"
        >
          <SImg
            :src="item.cover"
            :alt="item.title"
            cache-type="list-covers"
            class="aspect-square w-full rounded-xl mb-2 bg-on-surface/6"
          />
          <div class="truncate text-sm font-medium text-on-surface">{{ item.title }}</div>
          <div class="truncate text-xs text-on-surface-variant mt-0.5">{{ item.subtitle }}</div>
        </button>
      </div>
    </section>

    <!-- 雷达歌单 -->
    <section v-if="radarPlaylists.length > 0" class="mb-6">
      <div class="px-5 mb-3">
        <h2 class="text-xl font-bold text-on-surface">{{ t("am.discover.radar") }}</h2>
        <p class="text-xs text-on-surface-variant mt-0.5">{{ t("am.discover.radarSub") }}</p>
      </div>
      <div class="am-h-scroll px-5 gap-3.5 pb-1">
        <button
          v-for="item in radarPlaylists"
          :key="item.id"
          type="button"
          class="w-[36vw] max-w-[180px] shrink-0 border-none bg-transparent p-0 text-left cursor-pointer"
          @click="openPlaylist(item)"
        >
          <SImg
            :src="item.cover"
            :alt="item.title"
            cache-type="list-covers"
            class="aspect-square w-full rounded-xl mb-2 bg-on-surface/6"
          />
          <div class="truncate text-sm font-medium text-on-surface">{{ item.title }}</div>
          <div class="truncate text-xs text-on-surface-variant mt-0.5">{{ item.subtitle }}</div>
        </button>
      </div>
    </section>
  </div>
</template>
