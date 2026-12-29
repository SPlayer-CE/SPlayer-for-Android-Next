<script setup lang="ts">
defineOptions({ name: "Home" });

import type { Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import { useHomeHeader } from "@/composables/home/useHomeHeader";
import { useDailyRecommend } from "@/composables/home/useDailyRecommend";
import { useContinueListening } from "@/composables/home/useContinueListening";
import { useQuickActions } from "@/composables/home/useQuickActions";
import { useHomeDiscover } from "@/composables/home/useHomeDiscover";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { navigateToPlaylist, navigateToArtist, navigateToAlbum } from "@/utils/navigate";
import * as player from "@/core/player";
import RepeatDeck from "@/components/home/RepeatDeck.vue";
import PlaylistVinylShelf from "@/components/home/PlaylistVinylShelf.vue";
import ArtistRing from "@/components/home/ArtistRing.vue";
import AlbumStack from "@/components/home/AlbumStack.vue";
import { isAndroid } from "@/services/bridge";
import { useSettingsStore } from "@/stores/settings";

const { t } = useI18n();
const { isFloatingBar } = useFloatingPlayerBar();
const { useMobileLayout } = useResponsiveLayout();
const settings = useSettingsStore();

/** 当前是否为安卓新版移动端界面 */
const modernHome = computed(() => isAndroid && settings.appearance.mobileUiStyle === "modern");

/** 头部 */
const { greetingTitle, greetingSub, headerStats, load: loadHeader } = useHomeHeader();
/** 重点推荐 */
const {
  hero,
  loading: heroLoading,
  previewTracks: heroPreview,
  playAll: playHero,
  addToQueue: addHeroToQueue,
  load: loadHero,
} = useDailyRecommend();
/** 快捷入口 */
const { quickActions } = useQuickActions();
/** 继续聆听 / 反复聆听 */
const {
  items: continueItems,
  title: continueTitle,
  subtitle: continueSubtitle,
  load: loadContinue,
} = useContinueListening();

/** 推荐内容：推荐歌单 / 雷达 / 歌手 / 新碟 */
const {
  recommendPlaylists,
  recommendTitle,
  recommendSubtitle,
  radarPlaylists,
  artists,
  newAlbums,
  load: loadDiscover,
} = useHomeDiscover();

onMounted(() => {
  void loadHeader();
  void loadHero();
  void loadContinue();
  void loadDiscover();
});

/** 拼接歌手名 */
const artistName = (track: Track): string => track.artists.map((artist) => artist.name).join(" / ");

/** 序号补零为两位 */
const trackNo = (index: number): string => String(index + 1).padStart(2, "0");

/** 打开歌单详情 */
const openPlaylist = (item: CoverItem): void => {
  navigateToPlaylist(item.id, { source: "netease", name: item.title });
};

/** 打开歌手页 */
const openArtist = (item: CoverItem): void => {
  navigateToArtist(item.title, { source: "netease", artistId: item.id });
};

/** 打开专辑页 */
const openAlbum = (item: CoverItem): void => {
  navigateToAlbum(item.title, { source: "netease", albumId: item.id });
};

/** 播放反复聆听曲目 */
const playTrack = (track: Track): void => {
  player.playNow(track);
};
</script>

<template>
  <div class="h-full">
    <div
      class="mx-auto flex max-w-[1400px] flex-col gap-6 pt-6"
      :class="[isFloatingBar ? 'pb-28' : 'pb-4', useMobileLayout ? 'px-4 gap-4 pt-4' : 'px-6']"
    >
      <div class="home-top flex flex-col gap-4 md:gap-6">
        <!-- 问候 -->
        <header
          class="home-top__greeting home-greeting flex flex-col md:flex-row md:items-start justify-between gap-4 md:gap-6"
        >
          <div class="min-w-0">
            <h1
              class="font-bold text-on-surface text-balance"
              :class="useMobileLayout ? 'text-2xl' : 'text-3xl'"
            >
              {{ greetingTitle }}
            </h1>
            <p class="mt-2 text-sm text-on-surface-variant/70">{{ greetingSub }}</p>
          </div>
          <div class="shrink-0 flex items-center gap-6" :class="useMobileLayout ? 'gap-4' : ''">
            <div v-for="stat in headerStats" :key="stat.label" class="text-right">
              <div class="flex items-baseline justify-end gap-0.5">
                <span class="text-2xl font-bold text-on-surface tabular-nums">
                  {{ stat.value }}
                </span>
                <span class="text-sm text-on-surface-variant">{{ stat.unit }}</span>
              </div>
              <div class="mt-0.5 text-xs text-on-surface-variant/50">{{ stat.label }}</div>
            </div>
          </div>
        </header>
        <!-- Hero -->
        <SCard
          v-if="heroLoading || hero"
          radius="xl"
          flush
          class="home-hero min-w-0"
          :class="modernHome ? '' : 'min-h-40 -mb-3'"
        >
          <div
            class="flex min-w-0"
            :class="
              useMobileLayout
                ? modernHome
                  ? 'flex-row items-center gap-3 p-3'
                  : 'flex-col items-center gap-3 p-3'
                : 'items-stretch gap-4 p-4'
            "
          >
            <!-- 封面 -->
            <div
              class="home-hero-cover shrink-0 self-center overflow-hidden rounded-xl"
              :class="useMobileLayout ? (modernHome ? 'size-20' : 'size-24') : 'size-32'"
            >
              <SImg
                :src="hero?.cover"
                :alt="hero?.title"
                cache-type="list-covers"
                class="size-full"
              />
            </div>
            <!-- 信息 -->
            <div
              class="flex w-full max-w-full min-w-0 flex-1 flex-col justify-center gap-1.5"
              :class="
                useMobileLayout
                  ? modernHome
                    ? 'items-start text-left'
                    : 'items-center text-center'
                  : ''
              "
            >
              <STag
                v-if="hero"
                type="default"
                round
                size="small"
                :class="useMobileLayout && !modernHome ? 'self-center' : 'self-start'"
              >
                {{ hero.tag }}
              </STag>
              <h2
                class="w-full max-w-full truncate font-bold text-on-surface"
                :class="useMobileLayout ? 'text-lg' : 'text-xl'"
              >
                {{ hero?.title }}
              </h2>
              <p class="w-full max-w-full truncate text-sm text-on-surface-variant/70">
                {{ hero?.subtitle }}
              </p>
              <div
                class="mt-0.5 flex items-center gap-2"
                :class="useMobileLayout && !modernHome ? 'flex-wrap justify-center' : ''"
              >
                <SButton
                  type="primary"
                  round
                  :size="useMobileLayout ? 32 : undefined"
                  :disabled="heroLoading"
                  @click="playHero"
                >
                  <template #icon><IconLucidePlay /></template>
                  {{ t("home.hero.play") }}
                </SButton>
                <SButton
                  variant="secondary"
                  round
                  :size="useMobileLayout ? 32 : undefined"
                  :disabled="heroLoading"
                  @click="addHeroToQueue"
                >
                  <template #icon><IconLucidePlus /></template>
                  {{ t("home.hero.addQueue") }}
                </SButton>
              </div>
            </div>
            <!-- 队列预览 -->
            <ul
              v-if="heroPreview.length > 0"
              class="hidden w-100 shrink-0 flex-col border-l border-on-surface/8 pl-4 lg:flex"
            >
              <li
                v-for="(track, index) in heroPreview"
                :key="`${track.source}:${track.id}`"
                class="flex flex-1 items-center gap-2.5"
              >
                <span class="w-5 shrink-0 text-xs tabular-nums text-on-surface-variant/35">
                  {{ trackNo(index) }}
                </span>
                <span class="flex-1 truncate text-sm text-on-surface">{{ track.title }}</span>
                <span class="max-w-24 shrink-0 truncate text-xs text-on-surface-variant/45">
                  {{ artistName(track) }}
                </span>
              </li>
            </ul>
          </div>
        </SCard>
        <!-- 快捷入口 -->
        <section v-if="modernHome" class="home-top__quick home-quick">
          <button
            v-for="action in quickActions"
            :key="action.title"
            type="button"
            class="home-quick__item"
            :title="action.desc"
            @click="action.run()"
          >
            <span class="home-quick__icon">
              <component :is="action.icon" class="size-5" />
            </span>
            <span class="home-quick__label">{{ action.title }}</span>
          </button>
        </section>
        <section v-else class="home-top__quick grid grid-cols-2 md:grid-cols-4 gap-3">
          <SCard
            v-for="action in quickActions"
            :key="action.title"
            radius="xl"
            hoverable
            class="flex items-center gap-3"
            @click="action.run()"
          >
            <div
              class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
            >
              <component :is="action.icon" class="size-5" />
            </div>
            <div class="min-w-0">
              <div class="truncate text-sm font-medium text-on-surface">{{ action.title }}</div>
              <div class="truncate text-xs text-on-surface-variant/50">{{ action.desc }}</div>
            </div>
          </SCard>
        </section>
      </div>
      <!-- 继续聆听 / 反复聆听 -->
      <section
        class="home-section flex flex-col gap-3"
        :style="
          modernHome ? undefined : 'content-visibility: auto; contain-intrinsic-size: 0 300px'
        "
      >
        <div>
          <h3 class="text-lg font-semibold text-on-surface">{{ continueTitle }}</h3>
          <p v-if="continueSubtitle" class="mt-0.5 text-xs text-on-surface-variant/50">
            {{ continueSubtitle }}
          </p>
        </div>
        <RepeatDeck
          v-if="modernHome && continueItems.length > 0"
          :items="continueItems"
          @play="playTrack"
        />
        <div
          v-else-if="continueItems.length > 0"
          class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3"
        >
          <SCard
            v-for="(item, index) in continueItems"
            :key="`${item.track.source}:${item.track.id}`"
            radius="xl"
            size="small"
            hoverable
            class="group flex items-center gap-3"
            @click="player.playNow(item.track)"
          >
            <span
              class="w-5 shrink-0 text-center text-sm font-semibold tabular-nums text-on-surface-variant/30"
            >
              {{ trackNo(index) }}
            </span>
            <div class="relative size-12 shrink-0">
              <SImg
                :src="item.track.cover"
                :alt="item.track.title"
                cache-type="list-covers"
                class="size-12 rounded-lg"
              />
              <div
                class="absolute inset-0 flex items-center justify-center rounded-lg bg-black/45 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
              >
                <IconLucidePlay class="size-5 text-white" />
              </div>
            </div>
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm text-on-surface">{{ item.track.title }}</div>
              <div class="truncate text-xs text-on-surface-variant/50">
                {{ artistName(item.track) }}
              </div>
            </div>
            <span class="shrink-0 text-xs tabular-nums text-on-surface-variant/45">
              {{ t("home.continue.playCount", { count: item.playCount }, item.playCount) }}
            </span>
          </SCard>
        </div>
        <div
          v-else
          class="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-on-surface/12 py-10 text-on-surface-variant/40"
        >
          <IconLucideHeadphones class="size-7" />
          <span class="text-sm">{{ t("home.continue.empty") }}</span>
        </div>
      </section>
      <!-- 推荐歌单 / 专属歌单 -->
      <section
        v-if="recommendPlaylists.length > 0"
        class="home-section flex flex-col gap-3"
        :style="
          modernHome ? undefined : 'content-visibility: auto; contain-intrinsic-size: 0 500px'
        "
      >
        <div>
          <h3 class="text-lg font-semibold text-on-surface">{{ recommendTitle }}</h3>
          <p class="mt-0.5 text-xs text-on-surface-variant/50">{{ recommendSubtitle }}</p>
        </div>
        <PlaylistVinylShelf v-if="modernHome" :items="recommendPlaylists" @select="openPlaylist" />
        <CoverList
          v-else
          :items="recommendPlaylists"
          :virtual="false"
          :gap="16"
          @click="openPlaylist"
        />
      </section>
      <!-- 雷达歌单 -->
      <section
        v-if="radarPlaylists.length > 0"
        class="home-section home-section--radar flex flex-col gap-3"
        :style="
          modernHome ? undefined : 'content-visibility: auto; contain-intrinsic-size: 0 500px'
        "
      >
        <div>
          <h3 class="text-lg font-semibold text-on-surface">{{ t("home.radar.title") }}</h3>
          <p class="mt-0.5 text-xs text-on-surface-variant/50">{{ t("home.radar.subtitle") }}</p>
        </div>
        <CoverList :items="radarPlaylists" :virtual="false" :gap="16" @click="openPlaylist" />
      </section>
      <!-- 歌手推荐 -->
      <section
        v-if="artists.length > 0"
        class="home-section flex flex-col gap-3"
        :style="
          modernHome ? undefined : 'content-visibility: auto; contain-intrinsic-size: 0 400px'
        "
      >
        <div>
          <h3 class="text-lg font-semibold text-on-surface">{{ t("home.artists.title") }}</h3>
          <p class="mt-0.5 text-xs text-on-surface-variant/50">{{ t("home.artists.subtitle") }}</p>
        </div>
        <ArtistRing v-if="modernHome" :items="artists" @select="openArtist" />
        <CoverList
          v-else
          :items="artists"
          type="artist"
          :min-size="120"
          :virtual="false"
          :gap="16"
          @click="openArtist"
        />
      </section>
      <!-- 新碟上架 -->
      <section
        v-if="newAlbums.length > 0"
        class="home-section flex flex-col gap-3"
        :style="
          modernHome ? undefined : 'content-visibility: auto; contain-intrinsic-size: 0 500px'
        "
      >
        <div>
          <h3 class="text-lg font-semibold text-on-surface">{{ t("home.albums.title") }}</h3>
          <p class="mt-0.5 text-xs text-on-surface-variant/50">{{ t("home.albums.subtitle") }}</p>
        </div>
        <AlbumStack v-if="modernHome" :items="newAlbums" @select="openAlbum" />
        <CoverList v-else :items="newAlbums" :virtual="false" :gap="16" @click="openAlbum" />
      </section>
    </div>
  </div>
</template>
