<script setup lang="ts">
import { AM_NAV_ITEMS, isAmNavActive } from "./amNav";

const route = useRoute();
const router = useRouter();
const { t } = useI18n();

const go = (path: string): void => {
  if (route.path !== path) router.push(path);
};
</script>

<template>
  <aside class="am-nav-rail w-[72px] shrink-0 h-full flex flex-col items-center py-3 gap-2 z-10">
    <button
      v-for="item in AM_NAV_ITEMS"
      :key="item.path"
      type="button"
      class="w-14 h-14 rounded-2xl flex flex-col items-center justify-center gap-1 border-none bg-transparent cursor-pointer transition-colors"
      :class="
        isAmNavActive(route.path, item.path) ? 'bg-primary/12 text-primary' : 'text-on-surface/75'
      "
      @click="go(item.path)"
    >
      <component :is="item.icon" class="size-5.5" />
      <span class="text-[10px] leading-none">{{ t(item.labelKey) }}</span>
    </button>
    <div class="flex-1" />
    <AmHeaderMenu />
  </aside>
</template>
