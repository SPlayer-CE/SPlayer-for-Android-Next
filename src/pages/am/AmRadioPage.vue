<script setup lang="ts">
defineOptions({ name: "AmRadio" });

import type { CoverItem } from "@/types/artist";
import { useHomeDiscover } from "@/composables/home/useHomeDiscover";
import { useDailyRecommend } from "@/composables/home/useDailyRecommend";
import { useFmMode } from "@/composables/useFmMode";
import { navigateToPlaylist } from "@/utils/navigate";
import IconLucideChevronRight from "~icons/lucide/chevron-right";
import IconLucideEllipsisVertical from "~icons/lucide/ellipsis-vertical";

const { t } = useI18n();
const router = useRouter();
const { enterFmMode } = useFmMode();
const { recommendPlaylists, radarPlaylists, load: loadDiscover } = useHomeDiscover();
const { hero, previewTracks, playAll: playHero, load: loadHero } = useDailyRecommend();

onMounted(() => {
  void loadDiscover();
  void loadHero();
});

interface RadioTopCard {
  key: string;
  title: string;
  cover?: string;
  fallbackText: string;
  run: () => void;
}

const topCards = computed<RadioTopCard[]>(() => [
  {
    key: "fm",
    title: t("am.radio.fm"),
    cover: hero.value?.cover || previewTracks.value[0]?.cover || recommendPlaylists.value[0]?.cover,
    fallbackText: "FM",
    run: () => void enterFmMode(),
  },
  {
    key: "daily",
    title: t("am.radio.daily"),
    cover: hero.value?.cover || previewTracks.value[1]?.cover || recommendPlaylists.value[1]?.cover,
    fallbackText: "DAILY",
    run: () => {
      if (previewTracks.value.length > 0) void playHero();
      else router.push("/daily");
    },
  },
  ...radarPlaylists.value.slice(0, 2).map((item) => ({
    key: `radar-${item.id}`,
    title: item.title,
    cover: item.cover,
    fallbackText: "RADAR",
    run: () => navigateToPlaylist(item.id, { source: "netease", name: item.title }),
  })),
]);

const openPlaylist = (item: CoverItem): void => {
  navigateToPlaylist(item.id, { source: "netease", name: item.title });
};

/** 「新近内容」横滑宽卡数据 */
const recentItems = computed(() => {
  const base = [...recommendPlaylists.value, ...radarPlaylists.value];
  const seen = new Set<string>();
  return base
    .filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)))
    .slice(0, 12);
});
</script>

<template>
  <div class="am-flow-page">
    <AmPageHeader :title="t('am.nav.radio')" />

    <!-- 顶部方形电台大卡 -->
    <section class="mb-8">
      <div class="am-h-scroll px-5 gap-3.5 pb-1">
        <button
          v-for="card in topCards"
          :key="card.key"
          type="button"
          class="w-[36vw] max-w-[190px] shrink-0 border-none bg-transparent p-0 text-left cursor-pointer"
          @click="card.run"
        >
          <div
            class="relative aspect-square w-full rounded-xl overflow-hidden bg-primary/20 shadow-sm"
          >
            <SImg
              v-if="card.cover"
              :src="card.cover"
              :alt="card.title"
              cache-type="list-covers"
              class="size-full"
            />
            <div
              v-else
              class="size-full flex items-center justify-center text-white font-bold text-lg bg-gradient-to-br from-rose-500 to-orange-500"
            >
              {{ card.fallbackText }}
            </div>
            <div
              class="absolute inset-x-0 bottom-0 p-2.5 pt-10 pointer-events-none"
              style="background: linear-gradient(to top, rgb(0 0 0 / 0.65) 0%, transparent 100%)"
            >
              <div class="truncate text-sm font-semibold text-white leading-snug">
                {{ card.title }}
              </div>
            </div>
          </div>
        </button>
      </div>
    </section>

    <!-- 新近内容：左方封面 + 标题描述 + 竖三点 横向宽卡 -->
    <section v-if="recentItems.length > 0" class="mb-8">
      <div class="px-5 mb-3 flex items-center gap-1">
        <h2 class="text-xl font-bold text-on-surface m-0">{{ t("am.radio.recent") }}</h2>
        <IconLucideChevronRight class="size-5 text-on-surface-variant" />
      </div>
      <div class="am-h-scroll px-5 gap-5 pb-1">
        <div
          v-for="item in recentItems"
          :key="`recent-${item.id}`"
          class="w-[74vw] max-w-[360px] shrink-0 flex items-center gap-3.5 py-1"
        >
          <button
            type="button"
            class="flex items-center gap-3.5 flex-1 min-w-0 border-none bg-transparent p-0 text-left cursor-pointer"
            @click="openPlaylist(item)"
          >
            <SImg
              :src="item.cover"
              :alt="item.title"
              cache-type="list-covers"
              class="size-20 rounded-lg shrink-0 bg-on-surface/8"
            />
            <div class="flex flex-col min-w-0 gap-1.5">
              <span class="truncate text-base font-medium text-on-surface leading-snug">
                {{ item.title }}
              </span>
              <span class="truncate text-sm text-on-surface-variant leading-snug">
                {{ item.subtitle || item.title }}
              </span>
            </div>
          </button>
          <button
            type="button"
            class="size-10 shrink-0 rounded-full inline-flex items-center justify-center border-none bg-transparent text-on-surface-variant cursor-pointer"
            :aria-label="t('common.more')"
            @click="openPlaylist(item)"
          >
            <IconLucideEllipsisVertical class="size-4.5" />
          </button>
        </div>
      </div>
    </section>

    <!-- 推荐歌单网格流 -->
    <section v-if="recommendPlaylists.length > 0">
      <h2 class="px-5 mb-3 text-xl font-bold text-on-surface">{{ t("am.radio.playlists") }}</h2>
      <div class="px-5 grid grid-cols-2 gap-4">
        <button
          v-for="item in recommendPlaylists"
          :key="`grid-${item.id}`"
          type="button"
          class="border-none bg-transparent p-0 text-left cursor-pointer"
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
