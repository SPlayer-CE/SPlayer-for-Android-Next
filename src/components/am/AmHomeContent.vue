<script setup lang="ts">
import type { CoverItem } from "@/types/artist";
import { useHomeDiscover } from "@/composables/home/useHomeDiscover";
import { useContinueListening } from "@/composables/home/useContinueListening";
import { navigateToPlaylist, navigateToArtist, navigateToAlbum } from "@/utils/navigate";
import * as player from "@/core/player";
import IconLucideChevronRight from "~icons/lucide/chevron-right";

const { t } = useI18n();

const {
  recommendPlaylists,
  radarPlaylists,
  artists,
  newAlbums,
  load: loadDiscover,
} = useHomeDiscover();
const { items: continueItems, load: loadContinue } = useContinueListening();

onMounted(() => {
  void loadDiscover();
  void loadContinue();
});

const openPlaylist = (item: CoverItem): void => {
  navigateToPlaylist(item.id, { source: "netease", name: item.title });
};

const openArtist = (item: CoverItem): void => {
  navigateToArtist(item.title, { source: "netease", artistId: item.id });
};

const openAlbum = (item: CoverItem): void => {
  navigateToAlbum(item.title, { source: "netease", albumId: item.id });
};

const artistNames = (artists?: { name: string }[]): string =>
  (artists ?? []).map((a) => a.name).join(" / ");
</script>

<template>
  <div class="am-flow-page">
    <AmPageHeader :title="t('am.nav.home')" />

    <!-- 专属精选推荐：大方卡横滑，图上叠加双行角标文字 -->
    <section v-if="recommendPlaylists.length > 0" class="mb-7">
      <h2 class="px-5 mb-3 text-lg font-bold text-on-surface">{{ t("am.home.featured") }}</h2>
      <div class="am-h-scroll px-5 gap-3.5 pb-1">
        <button
          v-for="item in recommendPlaylists.slice(0, 8)"
          :key="item.id"
          type="button"
          class="w-[58vw] max-w-[270px] shrink-0 border-none bg-transparent p-0 text-left cursor-pointer"
          @click="openPlaylist(item)"
        >
          <div
            class="relative aspect-square w-full rounded-xl overflow-hidden bg-on-surface/6 shadow-sm"
          >
            <SImg :src="item.cover" :alt="item.title" cache-type="list-covers" class="size-full" />
            <div
              class="absolute inset-x-0 bottom-0 p-3.5 pt-12 pointer-events-none"
              style="
                background: linear-gradient(
                  to top,
                  rgb(0 0 0 / 0.7) 0%,
                  rgb(0 0 0 / 0.28) 55%,
                  transparent 100%
                );
              "
            >
              <div class="text-xs text-white/80 leading-snug mb-1">
                {{ t("am.home.featuredTag") }}
              </div>
              <div class="truncate text-[17px] font-semibold text-white leading-snug">
                {{ item.title }}
              </div>
            </div>
          </div>
        </button>
      </div>
    </section>

    <!-- 最近播放：封面方卡 + 歌名/歌手 -->
    <section v-if="continueItems.length > 0" class="mb-7">
      <button
        type="button"
        class="px-5 mb-3 flex items-center gap-1 border-none bg-transparent p-0 cursor-pointer"
        @click="$router.push('/history')"
      >
        <span class="text-lg font-bold text-on-surface">{{ t("am.home.recent") }}</span>
        <IconLucideChevronRight class="size-5 text-on-surface-variant" />
      </button>
      <div class="am-h-scroll px-5 gap-3.5 pb-1">
        <button
          v-for="item in continueItems.slice(0, 12)"
          :key="`${item.track.source}:${item.track.id}`"
          type="button"
          class="w-[33vw] max-w-[170px] shrink-0 border-none bg-transparent p-0 text-left cursor-pointer"
          @click="player.playNow(item.track)"
        >
          <SImg
            :src="item.track.cover"
            :alt="item.track.title"
            cache-type="list-covers"
            class="aspect-square w-full rounded-xl mb-2 bg-on-surface/6"
          />
          <div class="truncate text-sm font-medium text-on-surface leading-snug">
            {{ item.track.title }}
          </div>
          <div class="truncate text-xs text-on-surface-variant mt-0.5">
            {{ artistNames(item.track.artists) }}
          </div>
        </button>
      </div>
    </section>

    <!-- 雷达歌单 -->
    <section v-if="radarPlaylists.length > 0" class="mb-7">
      <div class="px-5 mb-3">
        <h2 class="text-lg font-bold text-on-surface">{{ t("am.home.radar") }}</h2>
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

    <!-- 热门歌手 -->
    <section v-if="artists.length > 0" class="mb-7">
      <h2 class="px-5 mb-3 text-lg font-bold text-on-surface">{{ t("am.home.artists") }}</h2>
      <div class="am-h-scroll px-5 gap-4 pb-1">
        <button
          v-for="item in artists"
          :key="item.id"
          type="button"
          class="w-24 shrink-0 border-none bg-transparent p-0 flex flex-col items-center cursor-pointer"
          @click="openArtist(item)"
        >
          <SImg
            :src="item.cover"
            :alt="item.title"
            cache-type="list-covers"
            class="size-24 rounded-full mb-2 bg-on-surface/6"
          />
          <span class="w-full truncate text-center text-xs text-on-surface">{{ item.title }}</span>
        </button>
      </div>
    </section>

    <!-- 新碟上架 -->
    <section v-if="newAlbums.length > 0" class="mb-4">
      <h2 class="px-5 mb-3 text-lg font-bold text-on-surface">{{ t("am.discover.newAlbums") }}</h2>
      <div class="am-h-scroll px-5 gap-3.5 pb-1">
        <button
          v-for="item in newAlbums"
          :key="item.id"
          type="button"
          class="w-[36vw] max-w-[180px] shrink-0 border-none bg-transparent p-0 text-left cursor-pointer"
          @click="openAlbum(item)"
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
