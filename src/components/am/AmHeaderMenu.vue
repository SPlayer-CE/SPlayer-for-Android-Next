<script setup lang="ts">
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import { useThemeStore } from "@/stores/theme";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import IconLucideEllipsisVertical from "~icons/lucide/ellipsis-vertical";

const { t } = useI18n();
const theme = useThemeStore();
const { show: showSettings } = useSettingsDialog();

/** 界面缩放弹窗开关 */
const uiZoomOpen = ref(false);

const menuItems = computed<DropdownMenuItem[]>(() => [
  { key: "theme", label: t("am.headerMenu.theme") },
  { key: "zoom", label: t("am.headerMenu.zoom") },
  { key: "settings", label: t("am.headerMenu.settings"), separator: true },
]);

const onSelect = (key: string): void => {
  if (key === "theme") theme.cycleMode();
  else if (key === "zoom") uiZoomOpen.value = true;
  else if (key === "settings") showSettings();
};
</script>

<template>
  <SDropdownMenu :items="menuItems" align="end" @select="onSelect">
    <template #trigger>
      <button
        type="button"
        class="am-circle-btn size-11 shrink-0 rounded-full inline-flex items-center justify-center bg-on-surface/8 text-on-surface active:bg-on-surface/16 transition-colors cursor-pointer border-none"
        :aria-label="t('common.more')"
      >
        <IconLucideEllipsisVertical class="size-5" />
      </button>
    </template>
  </SDropdownMenu>
  <UiZoomDialog v-model:open="uiZoomOpen" />
</template>
