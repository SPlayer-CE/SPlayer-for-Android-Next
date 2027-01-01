<script setup lang="ts">
import type { Track } from "@shared/types/player";
import type { SVirtualListExposed } from "@/components/ui/SVirtualList.vue";
import { useQueuePanel } from "@/composables/useQueuePanel";
import { useDragSort } from "@/composables/useDragSort";
import { useAmUi } from "@/composables/useAmUi";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import * as player from "@/core/player";

const props = withDefaults(
  defineProps<{
    dragSort?: boolean;
  }>(),
  {
    dragSort: true,
  },
);

const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();
const amUiEnabled = useAmUi();
const { useMobileLayout } = useResponsiveLayout();
/** AM 移动端播放队列专属样式（桌面 Toolbar 与非 AM 移动端保持原样） */
const isAmQueue = computed(() => amUiEnabled.value && useMobileLayout.value);
const listRef = shallowRef<SVirtualListExposed | null>(null);
const {
  queue,
  queueLength,
  activePlayIndex,
  lanRemoteQueue,
  formatArtists,
  playAt,
  removeAt,
  clearConfirmOpen,
  clearAll,
  scrollToCurrent,
} = useQueuePanel({ listRef });

const {
  isDragging,
  draggedIndex,
  dropIndicator,
  dragLabelData,
  dragLabelPosition,
  handlePointerDown,
} = useDragSort({
  virtualListRef: listRef,
  itemCount: queueLength,
  // 从设备不可重排主机队列，拖动仅作视觉跟随不入库
  onReorder: (from, to) => {
    if (lanRemoteQueue.value) return;
    player.moveInQueue(from, to);
  },
  triggerMode: "longpress",
});

/** 点歌后关闭弹层 */
const onPlay = (index: number): void => {
  playAt(index);
  emit("close");
};

/** 清空后关闭弹层 */
const onClear = (): void => {
  clearAll();
  emit("close");
};
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div
      class="shrink-0 flex items-start justify-between gap-2 border-b border-b-solid border-b-on-surface/8"
      :class="isAmQueue ? 'px-5 pt-3 pb-3' : 'px-3 pt-3.5 pb-2.5'"
    >
      <div class="flex flex-col min-w-0">
        <span
          class="leading-tight truncate"
          :class="isAmQueue ? 'text-lg font-bold' : 'text-sm font-semibold'"
        >
          {{ t("playlist.title") }}
        </span>
        <span class="text-xs text-on-surface-variant leading-tight mt-0.5">
          {{ t("common.totalSongs", { count: queueLength }) }}
        </span>
      </div>
      <div class="shrink-0 flex items-center gap-0.5">
        <SButton
          variant="ghost"
          circle
          size="small"
          :disabled="queueLength === 0"
          @click="scrollToCurrent"
        >
          <template #icon><IconLucideLocate /></template>
        </SButton>
        <SButton
          v-if="!lanRemoteQueue"
          variant="ghost"
          circle
          size="small"
          :disabled="queueLength === 0"
          @click="clearConfirmOpen = true"
        >
          <template #icon><IconLucideTrash2 /></template>
        </SButton>
        <SButton variant="ghost" circle size="small" @click="$emit('close')">
          <template #icon><IconLucideX /></template>
        </SButton>
      </div>
    </div>
    <!-- 列表 -->
    <div
      v-if="queueLength > 0"
      class="flex-1 min-h-0"
      :class="[isAmQueue ? 'py-2' : 'py-1', { 'cursor-grabbing select-none': isDragging }]"
    >
      <SVirtualList
        ref="listRef"
        :items="queue"
        :item-height="isAmQueue ? 68 : 60"
        item-fixed
        height="100%"
        :default-scroll-index="Math.max(0, activePlayIndex)"
        :get-item-key="(item: Track) => item.id"
      >
        <template #default="{ item, index }: { item: Track; index: number }">
          <div class="relative" :class="isAmQueue ? 'px-3 py-0.5' : 'px-2 py-0.5'">
            <div
              v-if="isDragging && dropIndicator.index === index"
              :class="[
                'absolute left-3 right-3 h-0.5 rounded-full z-10 pointer-events-none bg-primary',
                dropIndicator.position === 'top' ? 'top-0' : 'bottom-0',
              ]"
            />
            <div
              class="group flex items-center gap-3 cursor-pointer transition-[background-color,opacity] duration-150 relative overflow-hidden"
              :class="[
                isAmQueue ? 'px-3 h-16 rounded-xl' : 'px-2 h-14 rounded-lg',
                index === activePlayIndex
                  ? isAmQueue
                    ? 'bg-primary/12 text-primary'
                    : 'bg-primary/20 text-primary'
                  : isAmQueue
                    ? 'hover:bg-on-surface/5 active:bg-on-surface/8'
                    : 'hover:bg-on-surface/8 active:bg-on-surface/14',
                isDragging && draggedIndex === index ? 'opacity-30' : 'opacity-100',
              ]"
              @click="onPlay(index)"
              @mousedown="
                props.dragSort && !lanRemoteQueue && handlePointerDown($event, index, item.title)
              "
              @touchstart.passive="
                props.dragSort && !lanRemoteQueue && handlePointerDown($event, index, item.title)
              "
            >
              <!-- 当前播放左侧指示条 -->
              <div
                v-if="index === activePlayIndex && !isAmQueue"
                class="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-7 rounded-full bg-primary"
              />
              <SImg
                :src="item.cover"
                cache-type="list-covers"
                class="shrink-0"
                :class="[
                  isAmQueue ? 'size-11 rounded-[6px]' : 'size-10 rounded',
                  index === activePlayIndex && !isAmQueue ? 'ring-2 ring-primary/50' : '',
                ]"
              />
              <div class="flex-1 min-w-0">
                <div
                  class="flex items-center gap-1.5 min-w-0 font-medium"
                  :class="isAmQueue ? 'text-[15px] leading-5' : 'text-[13px] leading-tight'"
                >
                  <span class="truncate">{{ item.title }}</span>
                  <IconLucideMusic
                    v-if="isAmQueue && index === activePlayIndex"
                    class="size-3.5 shrink-0 text-primary"
                  />
                </div>
                <div
                  class="truncate"
                  :class="[
                    isAmQueue
                      ? 'text-[13px] leading-[18px] mt-0.5'
                      : 'text-[11px] leading-tight mt-0.5',
                    index === activePlayIndex
                      ? isAmQueue
                        ? 'text-primary/75'
                        : 'text-primary/70'
                      : 'text-on-surface-variant',
                  ]"
                >
                  {{ formatArtists(item.artists) }}
                </div>
              </div>
              <SButton
                v-if="!lanRemoteQueue"
                variant="ghost"
                circle
                :size="isAmQueue ? 'small' : 'tiny'"
                :class="
                  isAmQueue
                    ? 'opacity-100 text-on-surface/45 shrink-0'
                    : 'opacity-0 group-hover:opacity-100'
                "
                @click.stop="removeAt(index)"
              >
                <template #icon><IconLucideX /></template>
              </SButton>
            </div>
          </div>
        </template>
      </SVirtualList>
    </div>
    <!-- 空 -->
    <div v-else class="flex-1 flex items-center justify-center text-on-surface-variant/50">
      <div class="text-center">
        <IconLucideListMusic class="size-8 mx-auto mb-1.5 opacity-40" />
        <div class="text-xs">{{ t("playlist.empty") }}</div>
      </div>
    </div>

    <!-- 清空确认 -->
    <SDialog v-model:open="clearConfirmOpen" :title="t('playlist.clearConfirmTitle')">
      {{ t("playlist.clearConfirmContent") }}
      <template #footer="{ close }">
        <SButton variant="secondary" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton type="error" variant="secondary" @click="onClear">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>

    <!-- 拖拽标签 -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition-opacity duration-150"
        enter-from-class="opacity-0"
        leave-active-class="transition-opacity duration-200"
        leave-to-class="opacity-0"
      >
        <div
          v-if="isDragging && dragLabelData"
          class="fixed z-9999 pointer-events-none max-w-60 truncate px-4 py-2 rounded-full text-sm font-medium shadow-lg bg-surface-bright text-on-surface"
          :style="{
            top: `${dragLabelPosition.top + 12}px`,
            left: `${dragLabelPosition.left + 12}px`,
          }"
        >
          {{ dragLabelData.name }}
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
