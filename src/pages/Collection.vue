<script setup lang="ts">
import type { Ref } from "vue";
import type { PlaybackContext, TrackSource } from "@shared/types/player";
import type { Collection, CollectionType } from "@/types/collection";
import type { SongListSortKey } from "@/types/list";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { loadCollection as loadCollectionService } from "@/services/collection";
import { getErrorMessage } from "@/utils/errors";
import { getCollectionShareUrl } from "@/utils/format/shareUrl";
import { useCopyText } from "@/composables/useCopyText";
import { useStatusStore } from "@/stores/status";
import { useCollectionSubscribe } from "@/composables/collection/useCollectionSubscribe";
import { usePlaylistManage } from "@/composables/collection/usePlaylistManage";
import { useAmUi } from "@/composables/useAmUi";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import SongList from "@/components/list/SongList.vue";
import { formatTime } from "@/utils/time";
import * as player from "@/core/player";
import IconLucidePencil from "~icons/lucide/pencil";
import IconLucideTrash2 from "~icons/lucide/trash-2";
import IconLucideListChecks from "~icons/lucide/list-checks";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideHourglass from "~icons/lucide/hourglass";
import IconLucideCalendar from "~icons/lucide/calendar";
import IconLucideUser from "~icons/lucide/user";
import IconLucideChevronDown from "~icons/lucide/chevron-down";
import IconMaterialSymbolsFavoriteRounded from "~icons/material-symbols/favorite-rounded";
import IconMaterialSymbolsFavoriteOutlineRounded from "~icons/material-symbols/favorite-outline-rounded";
import IconMoreHorizontal from "~icons/lucide/more-horizontal";
import IconLucideEllipsisVertical from "~icons/lucide/ellipsis-vertical";
import IconCopy from "~icons/lucide/copy";
import IconLucideArrowLeft from "~icons/lucide/arrow-left";
import IconLucideShare from "~icons/lucide/share";
import IconLucideShuffle from "~icons/lucide/shuffle";
import IconLucidePlay from "~icons/lucide/play";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const status = useStatusStore();
const landscapeTools = inject<Ref<HTMLElement | null>>("landscapeTools");
const { copy } = useCopyText();
const { useMobileLayout } = useResponsiveLayout();

const source = route.params.source as TrackSource;
const type = route.params.type as CollectionType;

/** 按合集类型隔离排序偏好 */
const sortKey = computed<SongListSortKey>(() => `collection.${type}`);
const id = route.params.id as string;

const collection = shallowRef<Collection | null>(null);
/** 正在加载 */
const loading = ref(false);
/** 错误信息 */
const error = ref("");
/** 取消当次加载 */
let loadAbort: AbortController | null = null;

/** 折叠状态 */
const collapsed = ref(false);
/** 简介弹窗 */
const descriptionOpen = ref(false);

/** 滚动超过阈值折叠 */
const handleListScroll = (event: Event) => {
  const scrollTop = (event.target as HTMLElement).scrollTop;
  if (!collapsed.value && scrollTop > 10) {
    collapsed.value = true;
  } else if (collapsed.value && scrollTop === 0) {
    collapsed.value = false;
  }
};

/** 加载数据 */
const loadCollection = async (): Promise<void> => {
  collapsed.value = false;
  loadAbort?.abort();
  const myAbort = new AbortController();
  loadAbort = myAbort;
  loading.value = true;
  error.value = "";

  try {
    await loadCollectionService(source, type, id, {
      fallbackName: typeof route.query.name === "string" ? route.query.name : undefined,
      signal: myAbort.signal,
      onUpdate: (next) => {
        if (myAbort.signal.aborted) return;
        collection.value = next;
      },
    });
  } catch (err) {
    if (myAbort.signal.aborted) return;
    error.value = getErrorMessage(err, t("errors.UNKNOWN"));
  } finally {
    if (!myAbort.signal.aborted) loading.value = false;
  }
};

/**
 * 乐观过滤本地 tracks
 * @param removedIds 已成功删除的曲目 id 列表
 */
const handleTracksRemoved = (removedIds: string[]): void => {
  if (!collection.value || removedIds.length === 0) return;
  const removed = new Set(removedIds);
  const tracks = collection.value.tracks.filter((track) => !removed.has(track.id));
  collection.value = {
    ...collection.value,
    tracks,
    trackCount: tracks.length,
  };
};

const typeLabel = computed(() => {
  const map: Record<CollectionType, string> = {
    album: t("collection.album"),
    playlist: t("collection.playlist"),
    radio: t("collection.radio"),
    cloud: t("cloud.title"),
  };
  return map[type] ?? "";
});

/** 合集所属范围 */
const scopeLabel = computed(() =>
  t(source === "local" ? "collection.scope.local" : "collection.scope.online"),
);

/** 总时长 */
const totalDuration = computed(() => {
  if (!collection.value) return "";
  const total = collection.value.tracks.reduce((sum, t) => sum + t.duration, 0);
  return total > 0 ? formatTime(total) : "";
});

/** 歌手文本 */
const artistText = computed(() => {
  if (!collection.value?.artists?.length) return "";
  return collection.value.artists.map((a) => a.name).join(" / ");
});

/** 歌手或创建者 */
const creatorText = computed(() => {
  return artistText.value || collection.value?.creator || "";
});

/** 更新时间文本 */
const updateTimeText = computed(() => {
  if (!collection.value?.updateTime) return "";
  return new Date(collection.value.updateTime).toLocaleDateString();
});

const playbackContext = computed<PlaybackContext | undefined>(() => {
  const current = collection.value;
  if (!current || current.type === "cloud") return undefined;
  return {
    provider: current.source,
    originId: current.id,
    originType: current.type,
    originName: current.title,
  };
});

const handlePlayAll = () => {
  if (!collection.value?.tracks.length) return;
  player.playFrom(collection.value.tracks, 0, playbackContext.value);
};

/** AM 界面启用状态 */
const amUiEnabled = useAmUi();

/** AM 详情页随机播放：洗牌后从头起播 */
const handleShufflePlay = (): void => {
  const tracks = collection.value?.tracks;
  if (!tracks?.length) return;
  const shuffled = [...tracks];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  player.playFrom(shuffled, 0, playbackContext.value);
};

/** AM 详情页分享：复用复制分享链接逻辑 */
const handleAmShare = (): void => {
  if (collection.value) copy(getCollectionShareUrl(collection.value));
};

const searchQuery = ref("");
const mobileSearchExpanded = ref(false);
const mobileSearchWrapperRef = ref<HTMLElement | null>(null);
const mobileSearchInputRef = ref<{ focus: () => void } | null>(null);

const mobileSearchStyle = computed(() => ({
  width: mobileSearchExpanded.value ? "calc(var(--page-zoom-100vw, 100vw) - 40px)" : "100%",
  left: "0",
  height: "2.75rem",
}));

const expandMobileSearch = (): void => {
  mobileSearchExpanded.value = true;
  nextTick(() => mobileSearchInputRef.value?.focus());
};

const collapseMobileSearch = (): void => {
  mobileSearchExpanded.value = false;
};

const collapseMobileSearchInput = (): void => {
  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement) activeElement.blur();
  collapseMobileSearch();
};

/** 移动端搜索展开后，点击外部收起 */
const onDocumentPointerDown = (event: PointerEvent): void => {
  if (!mobileSearchExpanded.value) return;
  if (mobileSearchWrapperRef.value?.contains(event.target as Node)) return;
  collapseMobileSearch();
};

/** 歌曲列表引用 */
const songListRef = shallowRef<InstanceType<typeof SongList> | null>(null);

/** 收藏 / 取消收藏 */
const subscribe = useCollectionSubscribe(collection);

/** 歌单管理：编辑 + 删除 */
const manage = usePlaylistManage(collection, {
  onEdited: () => loadCollection(),
  onDeleted: () => {
    if (window.history.length > 1) router.back();
    else router.replace("/");
  },
});

/** 更多菜单 */
const editLabel = computed(() => t("collection.edit", { type: typeLabel.value }));

const moreMenuItems = computed<DropdownMenuItem[]>(() => {
  const isOnline = source !== "local" && source !== "streaming";
  const isLocal = source === "local";
  const list: DropdownMenuItem[] = [
    { key: "globalSearch", label: t("nav.searchPlaceholder"), show: !!landscapeTools?.value },
    { key: "batchManage", label: t("songList.batch.manage"), icon: IconLucideListChecks },
    { key: "edit", label: editLabel.value, icon: IconLucidePencil, show: manage.canManage.value },
    {
      key: "delete",
      label: t("collection.delete", { type: typeLabel.value }),
      icon: IconLucideTrash2,
      separator: true,
      show: manage.canManage.value,
    },
    {
      key: "more",
      label: t("collection.context.more"),
      icon: markRaw(IconMoreHorizontal),
      children: [
        {
          key: "copyTitle",
          label: t(`collection.context.${type}.copyTitle`),
          icon: markRaw(IconCopy),
        },
        {
          key: "copyId",
          label: t(`collection.context.${type}.copyId`),
          icon: markRaw(IconCopy),
          show: !isLocal,
        },
        {
          key: "copyUrl",
          label: t(`collection.context.${type}.copyUrl`),
          icon: markRaw(IconCopy),
          show: isOnline && type !== "cloud",
        },
      ],
    },
  ];
  return list;
});

const handleMoreMenu = (key: string) => {
  switch (key) {
    case "globalSearch":
      status.searchOpen = true;
      break;
    case "batchManage":
      songListRef.value?.enterBatch();
      break;
    case "edit":
      manage.openEdit();
      break;
    case "delete":
      manage.openDelete();
      break;
    case "copyTitle":
      copy(collection.value?.title);
      break;
    case "copyId":
      copy(collection.value?.id);
      break;
    case "copyUrl":
      copy(getCollectionShareUrl(collection.value));
      break;
  }
};

watch(mobileSearchExpanded, (expanded) => {
  if (expanded) {
    nextTick(() => document.addEventListener("pointerdown", onDocumentPointerDown, true));
  } else {
    document.removeEventListener("pointerdown", onDocumentPointerDown, true);
  }
});

onMounted(() => {
  loadCollection();
});

onBeforeUnmount(() => {
  loadAbort?.abort();
  document.removeEventListener("pointerdown", onDocumentPointerDown, true);
});
</script>

<template>
  <div class="flex flex-col h-full" :class="{ 'am-collection-detail': amUiEnabled }">
    <!-- 头部信息（AM 界面走内联 AM 头部，不使用横屏 Teleport 容器） -->
    <Teleport
      v-if="!amUiEnabled && landscapeTools && collection && route.name === 'collection'"
      :to="landscapeTools"
    >
      <div class="landscape-collection flex items-center gap-1.5">
        <button
          v-if="!mobileSearchExpanded && !searchQuery"
          class="collection-info flex items-center min-w-0 flex-1 gap-2 text-left"
          type="button"
          :disabled="!collection.description"
          @click="descriptionOpen = true"
        >
          <SImg
            :src="collection.cover"
            :alt="collection.title"
            cache-type="list-covers"
            class="size-10 rounded-lg shrink-0"
          />
          <span class="min-w-0">
            <span class="block truncate text-base font-semibold">{{ collection.title }}</span>
            <span v-if="creatorText" class="block truncate text-xs text-on-surface-variant">
              {{ creatorText }}
            </span>
          </span>
        </button>
        <div
          v-if="mobileSearchExpanded || searchQuery"
          ref="mobileSearchWrapperRef"
          class="min-w-0 flex-1"
        >
          <SInput
            ref="mobileSearchInputRef"
            v-model="searchQuery"
            round
            clearable
            :placeholder="t('common.search')"
            @keydown.escape="collapseMobileSearchInput"
            @click="expandMobileSearch"
          >
            <template #suffix>
              <button
                type="button"
                class="collection-mobile-search__collapse"
                :aria-label="t('common.close')"
                @click.stop="
                  searchQuery = '';
                  collapseMobileSearchInput();
                "
              >
                <IconLucideChevronDown class="size-4" />
              </button>
            </template>
          </SInput>
        </div>
        <SButton
          v-else
          variant="tertiary"
          circle
          :size="42"
          :aria-label="t('common.search')"
          @click="expandMobileSearch"
        >
          <template #icon><IconLucideSearch /></template>
        </SButton>
        <button
          type="button"
          class="collection-mobile-action collection-mobile-action--primary"
          :disabled="!collection.tracks.length"
          :aria-label="t('common.playAll')"
          @click="handlePlayAll"
        >
          <IconLucidePlay class="size-4 shrink-0" />
          <span class="collection-mobile-action__label">{{ t("common.playAll") }}</span>
        </button>
        <SButton
          v-if="subscribe.available.value"
          variant="tertiary"
          circle
          :size="42"
          :disabled="subscribe.busy.value"
          :aria-label="
            t(subscribe.isSubscribed.value ? 'collection.unsubscribe' : 'collection.subscribe')
          "
          @click="subscribe.toggle"
        >
          <template #icon>
            <IconMaterialSymbolsFavoriteRounded
              v-if="subscribe.isSubscribed.value"
              class="text-primary"
            />
            <IconMaterialSymbolsFavoriteOutlineRounded v-else />
          </template>
        </SButton>
        <SDropdownMenu :items="moreMenuItems" align="end" @select="handleMoreMenu">
          <template #trigger>
            <SButton variant="tertiary" circle :size="42" :aria-label="t('common.more')">
              <template #icon><IconLucideEllipsis /></template>
            </SButton>
          </template>
        </SDropdownMenu>
      </div>
    </Teleport>
    <!-- AM 歌单详情头部：未折叠大封面居中 + 播放胶囊，滚动折叠为吸顶标题 -->
    <div v-if="amUiEnabled && collection" class="shrink-0 pt-2">
      <div class="flex items-center justify-between gap-3 px-5 min-h-11">
        <button
          type="button"
          class="size-11 rounded-full inline-flex items-center justify-center bg-on-surface/8 text-on-surface border-none cursor-pointer active:bg-on-surface/16 shrink-0"
          :aria-label="t('common.back')"
          @click="$router.back()"
        >
          <IconLucideArrowLeft class="size-5" />
        </button>
        <div v-if="collapsed" class="flex-1 min-w-0 px-2 text-center">
          <span class="text-base font-semibold text-on-surface line-clamp-1">
            {{ collection.title }}
          </span>
        </div>
        <div v-else class="flex-1" />
        <div class="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            class="size-11 rounded-full inline-flex items-center justify-center bg-on-surface/8 text-on-surface border-none cursor-pointer active:bg-on-surface/16"
            :aria-label="t('am.collection.share')"
            @click="handleAmShare"
          >
            <IconLucideShare class="size-5" />
          </button>
          <SDropdownMenu :items="moreMenuItems" align="end" @select="handleMoreMenu">
            <template #trigger>
              <button
                type="button"
                class="size-11 rounded-full inline-flex items-center justify-center bg-on-surface/8 text-on-surface border-none cursor-pointer active:bg-on-surface/16"
                :aria-label="t('common.more')"
              >
                <IconLucideEllipsisVertical class="size-5" />
              </button>
            </template>
          </SDropdownMenu>
        </div>
      </div>

      <template v-if="!collapsed">
        <div class="flex justify-center px-5 pt-4 pb-4">
          <SImg
            :src="collection.cover"
            :alt="collection.title"
            cache-type="list-covers"
            class="w-[58%] max-w-[264px] aspect-square rounded-2xl shadow-[0_18px_44px_rgba(0,0,0,0.28)] cursor-pointer"
            @click="descriptionOpen = true"
          />
        </div>
        <div class="px-6 text-center text-xl font-bold text-on-surface leading-snug line-clamp-2">
          {{ collection.title }}
          <span v-if="subscribe.isSubscribed.value" class="text-on-surface-variant">★</span>
        </div>
        <div
          v-if="creatorText"
          class="mt-1.5 px-6 text-center text-xs text-on-surface-variant truncate"
        >
          {{ creatorText }}
        </div>
      </template>

      <!-- 随机 / 播放胶囊 / 收藏或批量 -->
      <div class="flex items-center justify-between gap-4 px-7 pt-4 pb-3">
        <button
          type="button"
          class="size-12 rounded-full inline-flex items-center justify-center bg-on-surface/8 text-on-surface border-none cursor-pointer active:bg-on-surface/16 shrink-0"
          :disabled="!collection.tracks.length"
          :aria-label="t('am.collection.shuffle')"
          @click="handleShufflePlay"
        >
          <IconLucideShuffle class="size-5" />
        </button>
        <button
          type="button"
          class="flex-1 max-w-[230px] h-12 rounded-full inline-flex items-center justify-center gap-2 bg-on-surface text-surface text-base font-semibold border-none cursor-pointer active:scale-[0.98] transition-transform"
          :disabled="!collection.tracks.length"
          @click="handlePlayAll"
        >
          <IconLucidePlay class="size-4.5 fill-current" />
          <span>{{ t("am.collection.play") }}</span>
        </button>
        <button
          v-if="subscribe.available.value"
          type="button"
          class="size-12 rounded-full inline-flex items-center justify-center bg-on-surface/8 text-on-surface border-none cursor-pointer active:bg-on-surface/16 shrink-0"
          :class="{ 'text-primary': subscribe.isSubscribed.value }"
          :disabled="subscribe.busy.value"
          :aria-label="t('am.collection.subscribe')"
          @click="subscribe.toggle"
        >
          <IconMaterialSymbolsFavoriteRounded
            v-if="subscribe.isSubscribed.value"
            class="size-5 text-primary"
          />
          <IconMaterialSymbolsFavoriteOutlineRounded v-else class="size-5" />
        </button>
        <button
          v-else
          type="button"
          class="size-12 rounded-full inline-flex items-center justify-center bg-on-surface/8 text-on-surface border-none cursor-pointer active:bg-on-surface/16 shrink-0"
          :aria-label="t('am.collection.batch')"
          @click="songListRef?.enterBatch()"
        >
          <IconLucideListChecks class="size-5" />
        </button>
      </div>
    </div>
    <div
      v-else-if="!amUiEnabled && !(landscapeTools && route.name === 'collection') && collection"
      class="shrink-0 px-5 pb-2 modern-page-head modern-detail-head"
    >
      <div
        class="flex mt-2 transition-[gap,margin] duration-300"
        :class="[
          collapsed ? 'gap-3' : useMobileLayout ? 'gap-3' : 'gap-5',
          useMobileLayout ? 'items-start' : '',
        ]"
      >
        <!-- 封面 -->
        <SImg
          :src="collection.cover"
          :alt="collection.title"
          cache-type="list-covers"
          class="modern-detail-cover rounded-xl shrink-0 transition-[width,height] duration-300"
          :class="[
            collapsed
              ? useMobileLayout
                ? 'size-14'
                : 'size-20'
              : useMobileLayout
                ? 'size-24'
                : 'size-40',
          ]"
        />
        <!-- 信息 -->
        <div class="flex-1 flex flex-col min-w-0" :class="useMobileLayout ? 'py-0.5' : ''">
          <div
            class="flex flex-col transition-[gap] duration-300"
            :class="collapsed ? 'gap-0.5' : useMobileLayout ? 'gap-1' : 'gap-2'"
          >
            <div class="flex min-w-0 items-center gap-3">
              <h1
                class="min-w-0 flex-1 font-bold text-on-surface lh-normal transition-[font-size,line-height] duration-300"
                :class="[
                  collapsed
                    ? useMobileLayout
                      ? 'text-base truncate'
                      : 'text-xl truncate'
                    : useMobileLayout
                      ? 'text-xl line-clamp-2'
                      : 'text-3xl truncate',
                ]"
              >
                {{ collection.title }}
              </h1>
              <div
                v-if="!useMobileLayout"
                class="flex shrink-0 items-center gap-1 text-primary"
                :aria-label="`${scopeLabel} · ${typeLabel}`"
              >
                <STooltip :content="scopeLabel">
                  <span class="inline-flex size-6 cursor-default items-center justify-center">
                    <IconLucideHardDrive v-if="source === 'local'" class="size-4" />
                    <IconLucideGlobe2 v-else class="size-4" />
                  </span>
                </STooltip>
                <SDivider vertical />
                <STooltip :content="typeLabel">
                  <span
                    class="inline-flex size-6 cursor-default items-center justify-center text-primary/65"
                  >
                    <IconLucideDisc3 v-if="type === 'album'" class="size-4" />
                    <IconLucideListMusic v-else-if="type === 'playlist'" class="size-4" />
                    <IconLucideRadio v-else-if="type === 'radio'" class="size-4" />
                    <IconLucideCloud v-else class="size-4" />
                  </span>
                </STooltip>
              </div>
            </div>
            <div
              class="grid transition-[grid-template-rows,opacity] duration-300"
              :class="collapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'"
            >
              <div class="overflow-hidden flex flex-col gap-2">
                <!-- 简介 -->
                <SButton
                  v-if="collection.description"
                  variant="text"
                  size="auto"
                  block
                  static
                  class="group max-w-full overflow-hidden text-left text-sm"
                  :aria-label="t('collection.viewIntroduction')"
                  @click="descriptionOpen = true"
                >
                  <span
                    class="min-w-0 text-on-surface-variant/70 transition-colors duration-200 group-hover:text-on-surface-variant group-focus-visible:text-on-surface-variant"
                    :class="
                      useMobileLayout ? 'line-clamp-3 whitespace-pre-line leading-5' : 'truncate'
                    "
                  >
                    {{ collection.description }}
                  </span>
                </SButton>
                <p v-else class="text-sm text-on-surface-variant/70 truncate">
                  {{ t("collection.noDescription") }}
                </p>
                <div
                  class="flex items-center gap-3 text-sm leading-none text-on-surface-variant/50 modern-detail-meta"
                  :class="useMobileLayout ? 'flex-wrap gap-x-2 gap-y-1 text-xs' : ''"
                >
                  <span v-if="creatorText" class="flex items-center gap-1 min-w-0">
                    <IconLucideUser class="shrink-0" />
                    <span class="truncate">{{ creatorText }}</span>
                  </span>
                  <span class="flex items-center gap-1 shrink-0">
                    <IconLucideListMusic class="shrink-0" />
                    {{ t("common.totalSongs", { count: collection.tracks.length }) }}
                  </span>
                  <span v-if="totalDuration" class="flex items-center gap-1 shrink-0">
                    <IconLucideHourglass class="shrink-0" />
                    {{ t("collection.totalDuration", { time: totalDuration }) }}
                  </span>
                  <span v-if="updateTimeText" class="flex items-center gap-1 shrink-0">
                    <IconLucideCalendar class="shrink-0" />
                    {{ updateTimeText }}
                  </span>
                </div>
              </div>
            </div>
          </div>
          <!-- 桌面操作栏 -->
          <div
            v-if="!useMobileLayout"
            class="mt-auto flex items-center justify-between gap-3 modern-page-toolbar"
          >
            <div class="flex items-center gap-3">
              <SButton
                type="primary"
                variant="secondary"
                round
                :disabled="collection.tracks.length === 0"
                @click="handlePlayAll"
              >
                <template #icon>
                  <IconLucidePlay />
                </template>
                {{ t("common.playAll") }}
              </SButton>
              <SButton
                v-if="subscribe.available.value"
                variant="secondary"
                round
                :disabled="subscribe.busy.value"
                @click="subscribe.toggle"
              >
                <template #icon>
                  <IconMaterialSymbolsFavoriteRounded v-if="subscribe.isSubscribed.value" />
                  <IconMaterialSymbolsFavoriteOutlineRounded v-else />
                </template>
                {{
                  t(
                    subscribe.isSubscribed.value
                      ? "collection.unsubscribe"
                      : "collection.subscribe",
                  )
                }}
              </SButton>
              <SDropdownMenu
                v-if="moreMenuItems.length > 0"
                :items="moreMenuItems"
                align="start"
                @select="handleMoreMenu"
              >
                <template #trigger>
                  <SButton variant="secondary" circle :size="useMobileLayout ? 32 : undefined">
                    <template #icon>
                      <IconLucideEllipsis />
                    </template>
                  </SButton>
                </template>
              </SDropdownMenu>
            </div>
            <div class="relative h-9 shrink-0 w-40 modern-page-search">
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
          </div>
        </div>
      </div>
      <div
        v-if="useMobileLayout"
        class="grid grid-cols-[2.75rem_minmax(0,1fr)_4.75rem_4.75rem] gap-2 transition-[margin] duration-300"
        :class="collapsed ? 'mt-2' : 'mt-4'"
      >
        <div
          ref="mobileSearchWrapperRef"
          class="relative h-11 min-w-0 z-10"
          @click="expandMobileSearch"
        >
          <SInput
            ref="mobileSearchInputRef"
            v-model="searchQuery"
            :placeholder="mobileSearchExpanded ? t('common.search') : ''"
            clearable
            round
            class="collection-mobile-search absolute left-0 top-0 overflow-hidden transition-[border-color,box-shadow,background-color,width,right,opacity] duration-250"
            :class="
              mobileSearchExpanded
                ? 'z-50 backdrop-blur-lg bg-surface/80 shadow-lg ring-2 ring-primary/20'
                : 'collection-mobile-search--collapsed'
            "
            :style="mobileSearchStyle"
            @keydown.escape="collapseMobileSearch"
          >
            <template #prefix>
              <IconLucideSearch class="size-4 shrink-0" />
            </template>
            <template v-if="mobileSearchExpanded" #suffix>
              <button
                type="button"
                class="collection-mobile-search__collapse"
                :aria-label="t('common.close')"
                @pointerdown.stop
                @click.stop="collapseMobileSearchInput"
              >
                <IconLucideChevronDown class="size-4.5" />
              </button>
            </template>
          </SInput>
        </div>
        <button
          type="button"
          class="collection-mobile-action collection-mobile-action--primary"
          :disabled="collection.tracks.length === 0"
          @click="handlePlayAll"
        >
          <IconLucidePlay class="size-4 shrink-0" />
          <span class="collection-mobile-action__label">{{ t("common.playAll") }}</span>
        </button>
        <button
          v-if="subscribe.available.value"
          type="button"
          class="collection-mobile-action collection-mobile-action--compact"
          :disabled="subscribe.busy.value"
          @click="subscribe.toggle"
        >
          <IconMaterialSymbolsFavoriteRounded
            v-if="subscribe.isSubscribed.value"
            class="size-4 shrink-0"
          />
          <IconMaterialSymbolsFavoriteOutlineRounded v-else class="size-4 shrink-0" />
          <span class="collection-mobile-action__label">
            {{
              t(subscribe.isSubscribed.value ? "collection.unsubscribe" : "collection.subscribe")
            }}
          </span>
        </button>
        <div v-else />
        <SDropdownMenu
          v-if="moreMenuItems.length > 0"
          :items="moreMenuItems"
          align="end"
          @select="handleMoreMenu"
        >
          <template #trigger>
            <button
              type="button"
              class="collection-mobile-action collection-mobile-action--compact w-full"
            >
              <IconLucideEllipsis class="size-4 shrink-0" />
              <span class="collection-mobile-action__label">{{ t("common.more") }}</span>
            </button>
          </template>
        </SDropdownMenu>
        <div v-else />
      </div>
    </div>
    <Transition name="fade" mode="out-in" :duration="150">
      <div
        v-if="collection && collection.tracks.length > 0"
        :key="collection.id"
        class="flex-1 min-h-0"
      >
        <SongList
          ref="songListRef"
          :items="collection.tracks"
          :search-query="searchQuery"
          :show-index="!amUiEnabled"
          :class="{ 'am-collection-list': amUiEnabled }"
          :show-album="type !== 'album'"
          :show-size="source === 'local'"
          :source="source"
          :collection-type="type"
          :collection-id="id"
          :playback-context="playbackContext"
          :can-remove="manage.canManage.value"
          :sort-key="sortKey"
          enable-sort
          @scroll="handleListScroll"
          @change="handleTracksRemoved"
        />
      </div>
      <!-- 加载中 -->
      <div v-else-if="loading" key="loading" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/60">
          <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
          <div class="text-sm">{{ t("common.loading") }}</div>
        </div>
      </div>
      <!-- 错误态 -->
      <div v-else-if="error" key="error" class="flex-1 flex items-center justify-center px-6">
        <div class="text-center text-red-500/85">
          <IconLucideTriangleAlert class="size-14 mx-auto mb-4 opacity-50" />
          <div class="text-sm font-medium mb-1">{{ t("search.errorTitle") }}</div>
          <div class="text-xs opacity-80 break-all max-w-xs mb-4">{{ error }}</div>
          <SButton type="primary" variant="secondary" @click="loadCollection">
            <template #icon><IconLucideRefreshCw /></template>
            {{ t("common.retry") }}
          </SButton>
        </div>
      </div>
      <!-- 空状态 -->
      <div v-else-if="collection" key="empty" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50 modern-empty">
          <IconLucideMusic class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("collection.empty") }}</div>
        </div>
      </div>
    </Transition>
    <!-- 简介全文 -->
    <SDialog
      v-model:open="descriptionOpen"
      :title="t('collection.introduction', { type: typeLabel })"
      width="min(520px, calc(100vw - 40px))"
    >
      <p class="whitespace-pre-wrap break-words leading-6 text-on-surface-variant">
        {{ collection?.description }}
      </p>
    </SDialog>
    <!-- 编辑弹窗 -->
    <SDialog v-model:open="manage.editOpen.value" :title="editLabel" width="400px">
      <div class="flex flex-col gap-4">
        <SFormItem :label="t('collection.name', { type: typeLabel })">
          <SInput v-model="manage.editTitle.value" :disabled="manage.submitting.value" />
        </SFormItem>
        <SFormItem :label="t('collection.description', { type: typeLabel })">
          <SInput v-model="manage.editDescription.value" :disabled="manage.submitting.value" />
        </SFormItem>
      </div>
      <template #footer="{ close }">
        <SButton variant="secondary" :disabled="manage.submitting.value" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton
          type="primary"
          :disabled="!manage.editTitle.value.trim()"
          :loading="manage.submitting.value"
          @click="manage.saveEdit"
        >
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>
    <!-- 删除确认 -->
    <SDialog
      v-model:open="manage.deleteOpen.value"
      :title="t('collection.delete', { type: typeLabel })"
    >
      <p class="text-sm text-on-surface-variant">
        {{ t("collection.deleteConfirm", { type: typeLabel, title: collection?.title ?? "" }) }}
      </p>
      <template #footer="{ close }">
        <SButton variant="secondary" :disabled="manage.deleting.value" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton type="error" :loading="manage.deleting.value" @click="manage.confirmDelete">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>
  </div>
</template>

<style scoped>
.collection-info {
  appearance: none;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
}
.collection-info:enabled {
  cursor: pointer;
}
.collection-info:enabled:active {
  opacity: 0.7;
}
.landscape-collection .collection-mobile-action {
  flex: none;
  min-width: 42px;
  height: 42px;
}
@container landscape-tools (max-width: 385px) {
  .landscape-collection .collection-mobile-action__label {
    display: none;
  }
}
@container landscape-tools (max-width: 305px) {
  .collection-info > span {
    display: none;
  }
  .landscape-collection {
    gap: 3px;
  }
}
.collection-mobile-action {
  height: 2.75rem;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  padding: 0 0.625rem;
  border: 0;
  border-radius: 9999px;
  background: rgb(var(--s-on-surface) / 0.1);
  color: rgb(var(--s-on-surface));
  appearance: none;
  cursor: pointer;
  transition:
    background-color 200ms cubic-bezier(0.4, 0, 0.2, 1),
    color 200ms cubic-bezier(0.4, 0, 0.2, 1),
    opacity 200ms cubic-bezier(0.4, 0, 0.2, 1),
    transform 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.collection-mobile-action:not(:disabled):active {
  transform: scale(0.96);
  background: rgb(var(--s-on-surface) / 0.16);
}

.collection-mobile-action:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.collection-mobile-action--primary {
  background: rgb(var(--s-primary) / 0.16);
  color: rgb(var(--s-primary));
}

.collection-mobile-action--primary:not(:disabled):active {
  background: rgb(var(--s-primary) / 0.24);
}

.collection-mobile-action--compact {
  gap: 0.25rem;
  padding-left: 0.5rem;
  padding-right: 0.5rem;
}

.collection-mobile-action__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.75rem;
  line-height: 1;
  font-weight: 600;
}

.collection-mobile-search {
  cursor: pointer;
  transition:
    border-color 250ms cubic-bezier(0.4, 0, 0.2, 1),
    box-shadow 250ms cubic-bezier(0.4, 0, 0.2, 1),
    background-color 250ms cubic-bezier(0.4, 0, 0.2, 1),
    width 250ms cubic-bezier(0.4, 0, 0.2, 1),
    right 250ms cubic-bezier(0.4, 0, 0.2, 1),
    opacity 250ms cubic-bezier(0.4, 0, 0.2, 1);
}

.collection-mobile-search--collapsed {
  justify-content: center;
  gap: 0;
  padding-left: 0;
  padding-right: 0;
  border-color: transparent;
  background: rgb(var(--s-on-surface) / 0.1);
  color: rgb(var(--s-on-surface));
}

.collection-mobile-search--collapsed :deep(input) {
  flex: 0 0 0;
  width: 0;
  opacity: 0;
}

.collection-mobile-search__collapse {
  width: 1.75rem;
  height: 1.75rem;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 9999px;
  background: transparent;
  color: rgb(var(--s-on-surface-variant) / 0.7);
  appearance: none;
  cursor: pointer;
  transition:
    background-color 200ms cubic-bezier(0.4, 0, 0.2, 1),
    color 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.collection-mobile-search__collapse:active {
  background: rgb(var(--s-on-surface) / 0.16);
  color: rgb(var(--s-on-surface));
}
</style>
