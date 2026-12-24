<script setup lang="ts">
import type { CoverItem } from "@/types/artist";
import artistFallback from "@/assets/images/artist.jpg";
import { isAndroid } from "@/services/bridge";

export interface CoverCardProps {
  /** 卡片数据 */
  item: CoverItem;
  /** 类型：default / artist */
  type?: "default" | "artist";
  /** 封面圆角 class */
  rounded?: string;
  /** 封面占位图 */
  fallback?: string;
}

const props = withDefaults(defineProps<CoverCardProps>(), {
  type: "default",
  rounded: "rounded-xl",
});

defineEmits<{ click: [] }>();

const coverRounded = computed(() => (props.type === "artist" ? "rounded-full" : props.rounded));
const actualFallback = computed(() => (props.type === "artist" ? artistFallback : props.fallback));
const coverAspectClass = computed(() =>
  props.item.aspect === "video" ? "aspect-video" : "aspect-square",
);
const cardClass = computed(() => [
  "cover-card cursor-pointer rounded-xl transition-colors duration-300",
  props.type === "artist" && "cover-card--artist",
  !isAndroid && "group",
  !isAndroid && props.type !== "artist" && "hover:bg-primary/10",
]);
const coverImageClass = computed(() => [
  "w-full",
  coverAspectClass.value,
  !isAndroid &&
    "transition-[transform,filter] duration-300 ease-out group-hover:scale-108 group-hover:brightness-80",
]);
const playButtonClass = computed(() => [
  "absolute size-9 flex items-center justify-center rounded-full",
  isAndroid
    ? "opacity-0"
    : "opacity-0 transition-[opacity,transform] duration-300 group-hover:opacity-100",
  props.type === "artist"
    ? "inset-0 m-auto"
    : ["right-2 bottom-2 bg-white/50", !isAndroid && "translate-y-1.5 group-hover:translate-y-0"],
]);
</script>

<template>
  <div :class="cardClass" @click="$emit('click')">
    <!-- 封面 -->
    <div class="cover-card__cover relative overflow-hidden" :class="coverRounded">
      <SImg
        :src="item.cover"
        :fallback="actualFallback"
        :alt="item.title"
        cache-type="list-covers"
        :class="coverImageClass"
      />
      <!-- 统计 -->
      <div
        v-if="item.badge"
        class="absolute right-2 top-2 rounded-full bg-black/35 px-2 py-0.5 text-xs font-medium text-white"
        :class="!isAndroid && 'backdrop-blur-sm'"
      >
        {{ item.badge }}
      </div>
      <!-- 播放按钮 -->
      <div :class="playButtonClass">
        <IconLucidePlay v-if="type !== 'artist'" class="size-4.5 text-white" />
        <IconLucideUser v-else class="size-8 text-white" />
      </div>
    </div>
    <!-- 信息 -->
    <div
      class="cover-card__meta flex flex-col gap-0.5 px-2.5 py-2.5"
      :class="type === 'artist' ? 'items-center' : ''"
    >
      <div
        class="text-sm text-on-surface line-clamp-2 leading-snug text-pretty"
        :class="type === 'artist' ? 'text-center w-full' : ''"
      >
        {{ item.title }}
      </div>
      <div
        v-if="item.subtitle"
        class="text-xs text-on-surface-variant/50 truncate"
        :class="type === 'artist' ? 'text-center w-full' : ''"
      >
        {{ item.subtitle }}
      </div>
    </div>
  </div>
</template>
