<script setup lang="ts">
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import { useThemeStore } from "@/stores/theme";
import { useUpdateStore } from "@/stores/update";
import NavSearch from "@/components/layout/NavSearch.vue";
import NavUser from "@/components/layout/NavUser.vue";
import LanSharePanel from "@/components/settings/custom/LanSharePanel.vue";
import { MODERN_NAV_ENTRIES, isModernNavActive } from "./modernNav";
import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";
import IconLucideChevronLeft from "~icons/lucide/chevron-left";
import IconLucideCircleArrowUp from "~icons/lucide/circle-arrow-up";
import IconSun from "~icons/lucide/sun";
import IconMoon from "~icons/lucide/moon";
import IconMonitor from "~icons/lucide/monitor";
import IconRefreshCw from "~icons/lucide/refresh-cw";
import IconTerminal from "~icons/lucide/terminal";
import IconSettings from "~icons/lucide/settings";
import IconScaling from "~icons/lucide/scaling";
import IconWifi from "~icons/lucide/wifi";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { show: showSettings } = useSettingsDialog();
const theme = useThemeStore();
const update = useUpdateStore();
const { useMobileLayout } = useResponsiveLayout();

/** 非主导航页面显示返回按钮，便于触控返回 */
const showBack = computed(
  () => !MODERN_NAV_ENTRIES.some((entry) => isModernNavActive(route.path, entry.key)),
);

/** 界面缩放弹窗开关 */
const uiZoomOpen = ref(false);

/** 局域网页面流转弹窗开关 */
const lanShareOpen = ref(false);

/** 移动端使用通栏搜索框，平板横屏保持与桌面一致的紧凑搜索框 */
const wideSearch = computed(() => useMobileLayout.value);

const themeIcon = computed(() => {
  if (theme.mode === "light") return IconMoon;
  if (theme.mode === "dark") return IconMonitor;
  return IconSun;
});

const themeLabel = computed(() => {
  if (theme.mode === "light") return t("settings.themeMode.dark");
  if (theme.mode === "dark") return t("settings.themeMode.system");
  return t("settings.themeMode.light");
});

const menuItems = computed<DropdownMenuItem[]>(() => [
  {
    key: "theme",
    label: themeLabel.value,
    icon: themeIcon.value,
    disabled: theme.appearanceStyle === "image",
  },
  { key: "uiZoom", label: t("uiZoom.title"), icon: IconScaling },
  { key: "lanShare", label: t("settings.lanShare.menuLabel"), icon: IconWifi },
  { key: "reload", label: t("nav.reload"), icon: IconRefreshCw, separator: true },
  { key: "devtools", label: t("nav.devtools"), icon: IconTerminal },
  { key: "settings", label: t("nav.globalSettings"), icon: IconSettings },
]);

const onMenuSelect = (key: string): void => {
  if (key === "theme") theme.cycleMode();
  else if (key === "reload") location.reload();
  else if (key === "devtools") window.api.system.toggleDevTools();
  else if (key === "uiZoom") uiZoomOpen.value = true;
  else if (key === "lanShare") lanShareOpen.value = true;
  else if (key === "settings") showSettings();
};
</script>

<template>
  <div class="modern-header flex items-center gap-2 flex-1 h-full min-w-0 app-drag-region relative">
    <!-- 子页面返回 -->
    <SButton
      v-if="showBack"
      class="app-no-drag shrink-0"
      variant="tertiary"
      circle
      :size="44"
      :icon-size="22"
      :aria-label="t('common.back')"
      @click="router.back()"
    >
      <template #icon><IconLucideChevronLeft /></template>
    </SButton>

    <!-- 搜索区 -->
    <div class="flex items-center gap-1.5 min-w-0" :class="wideSearch ? 'flex-1' : 'shrink-0'">
      <NavSearch :wide="wideSearch" />
    </div>
    <div v-if="!wideSearch" class="flex-1 min-w-4" />

    <!-- 右侧操作 -->
    <div class="flex items-center gap-1.5 shrink-0">
      <SButton
        v-if="update.hasUpdate"
        class="app-no-drag shrink-0"
        variant="tertiary"
        circle
        :size="44"
        :icon-size="22"
        :title="t('update.dialogTitle')"
        @click="update.openDialog()"
      >
        <template #icon><IconLucideCircleArrowUp /></template>
      </SButton>
      <NavUser />
      <SDropdownMenu :items="menuItems" @select="onMenuSelect">
        <template #trigger>
          <SButton class="app-no-drag shrink-0" variant="tertiary" circle :size="44">
            <template #icon><IconSettings /></template>
          </SButton>
        </template>
      </SDropdownMenu>
    </div>

    <UiZoomDialog v-model:open="uiZoomOpen" />
    <SDialog v-model:open="lanShareOpen" :title="t('settings.lanShare.menuLabel')" width="480px">
      <LanSharePanel />
    </SDialog>
  </div>
</template>
