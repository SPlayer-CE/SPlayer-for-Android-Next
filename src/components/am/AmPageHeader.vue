<script setup lang="ts">
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";

defineProps<{
  /** 大标题文本 */
  title: string;
}>();

const { isAndroidTablet } = useResponsiveLayout();
</script>

<template>
  <div class="am-page-head shrink-0 px-5 pt-[calc(var(--safe-area-top,0px)+18px)] pb-4">
    <div class="flex items-center justify-between gap-3">
      <h1 class="text-[32px] leading-[1.15] font-bold tracking-[-0.5px] text-on-surface truncate">
        {{ title }}
      </h1>
      <div class="flex items-center gap-2.5 shrink-0">
        <slot name="actions" />
        <AmHeaderMenu v-if="!isAndroidTablet" />
      </div>
    </div>
    <slot />
  </div>
</template>
