<script setup lang="ts">
import { useRoute, useRouter } from "vue-router";
import { useSettingsStore } from "@/stores/settings";
import { useMobileSidebar } from "@/composables/useMobileSidebar";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import { useTogetherStore } from "@/stores/together";
import IconMenu from "~icons/lucide/menu";
import GlassLens from "@/components/layout/GlassLens.vue";
import IconLucideHome from "~icons/lucide/home";
import IconLucideHistory from "~icons/lucide/history";
import IconLucideStar from "~icons/lucide/star";
import IconLucideMusic from "~icons/lucide/music";

const props = defineProps<{ landscape?: boolean }>();
const sidebar = useMobileSidebar();
const { show: showSettings } = useSettingsDialog();
const together = useTogetherStore();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const settings = useSettingsStore();

const liquidGlassEnabled = computed(() => settings.appearance.advancedEffects);

const BAR_HEIGHT = 64;
const TRACK_PADDING = 3;
const TAB_WIDTH = 88;
const ICON_SIZE = 22;

/** 底栏 tab 定义 */
const tabs = computed(() => [
  { path: "/", icon: IconLucideHome, label: t("nav.home") },
  {
    path: "/history",
    icon: IconLucideHistory,
    label: t(props.landscape ? "nav.historyShort" : "nav.history"),
  },
  {
    path: "/favorites",
    icon: IconLucideStar,
    label: t(props.landscape ? "nav.favoritesShort" : "nav.favorites"),
  },
  { path: "/library", icon: IconLucideMusic, label: t("nav.library") },
]);

/** 当前激活 tab 序号 */
const activeIndex = computed(() => {
  const path = route.path;
  if (path.startsWith("/history")) return 1;
  if (path.startsWith("/favorites")) return 2;
  if (path.startsWith("/library")) return 3;
  return 0;
});

const activeTabPath = computed(() => tabs.value[activeIndex.value]?.path ?? "/");
const sliderWidth = computed(() => TAB_WIDTH * tabs.value.length + TRACK_PADDING * 2);

const selectTab = (index: number): void => {
  const target = tabs.value[index];
  if (target && route.path !== target.path) {
    router.push(target.path);
  }
};
</script>

<template>
  <nav v-if="landscape" class="landscape-rail bg-surface-panel text-on-surface-variant">
    <button
      type="button"
      class="relative"
      :aria-label="t('nav.openSidebar')"
      @click="sidebar.show()"
    >
      <IconMenu class="size-5" />
      <span
        v-if="together.socialUnread > 0"
        class="absolute top-2 right-2 size-2 rounded-full bg-primary"
      />
    </button>
    <button
      v-for="(tab, index) in tabs"
      :key="tab.path"
      type="button"
      :aria-current="index === activeIndex ? 'page' : undefined"
      :aria-label="tab.label"
      @click="selectTab(index)"
    >
      <component :is="tab.icon" class="size-5" />
      <span class="w-full truncate text-[11px]">{{ tab.label }}</span>
    </button>
    <button type="button" :aria-label="t('nav.globalSettings')" @click="showSettings()">
      <IconLucideSettings class="size-5" />
    </button>
  </nav>
  <!-- 挂载到 #app 以跟随 usePageZoom 的整体缩放，避免缩小时遮挡歌曲栏 -->
  <Teleport v-else to="#app">
    <nav
      class="mobile-floating-nav"
      :style="{ paddingBottom: 'max(var(--safe-area-bottom), 4px)' }"
    >
      <div
        role="tablist"
        aria-label="导航栏"
        data-glass-host=""
        class="lg-navbar"
        :style="{
          width: `${sliderWidth}px`,
          height: `${BAR_HEIGHT}px`,
          padding: `${TRACK_PADDING}px`,
          borderRadius: `${BAR_HEIGHT / 2}px`,
        }"
        @contextmenu.prevent
      >
        <GlassLens v-if="liquidGlassEnabled" :value="activeTabPath" />
        <span
          v-else
          aria-hidden="true"
          class="lg-navbar__fallback-thumb"
          :style="{
            width: `${TAB_WIDTH}px`,
            transform: `translateX(${activeIndex * TAB_WIDTH}px)`,
          }"
        />
        <button
          v-for="(tab, index) in tabs"
          :key="tab.path"
          type="button"
          role="tab"
          :aria-selected="index === activeIndex"
          class="lg-navbar__item"
          :class="index === activeIndex ? 'lg-navbar__item--active' : ''"
          :style="{ width: `${TAB_WIDTH}px` }"
          @click="selectTab(index)"
        >
          <span
            v-if="liquidGlassEnabled && index === activeIndex"
            aria-hidden="true"
            data-glass-highlight=""
            class="lg-navbar__highlight"
          />
          <component :is="tab.icon" :size="ICON_SIZE" class="lg-navbar__icon" />
          <span class="lg-navbar__label">{{ tab.label }}</span>
        </button>
      </div>
    </nav>
  </Teleport>
</template>

<style scoped>
.landscape-rail {
  flex: none;
  width: 68px;
  padding: 4px 5px;
  display: flex;
  flex-direction: column;
  justify-content: space-evenly;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-left: 1px solid rgb(var(--s-on-surface) / 0.08);
}
.landscape-rail button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 44px;
  flex: 1 0 44px;
  max-height: 58px;
  appearance: none;
  padding: 0;
  border: 0;
  border-radius: 18px;
  background: transparent;
  cursor: pointer;
  touch-action: manipulation;
}
.landscape-rail button[aria-current="page"] {
  background-color: rgb(var(--s-primary) / 0.15);
  color: rgb(var(--s-primary));
  font-weight: 600;
}
.landscape-rail button:active {
  background-color: rgb(var(--s-primary) / 0.22);
}

.mobile-floating-nav {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 50;
  display: flex;
  justify-content: center;
  pointer-events: none;
  transform: translateY(var(--android-keyboard-offset, 0px));
}

.lg-navbar {
  position: relative;
  display: inline-flex;
  align-items: center;
  pointer-events: auto;
  user-select: none;
  margin-bottom: 8px;
  background-color: rgb(var(--s-surface-panel) / 0.52);
  backdrop-filter: blur(20px) saturate(1.8);
  -webkit-backdrop-filter: blur(20px) saturate(1.8);
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.24);
}

.lg-navbar__item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 3px;
  border-radius: 9999px;
  cursor: pointer;
  background: none;
  border: none;
  padding: 0;
  color: rgb(var(--s-on-surface-variant) / 0.72);
  transition: color 0.18s ease;
  outline: none;
  -webkit-tap-highlight-color: transparent;
}

.lg-navbar__item--active {
  color: rgb(var(--s-primary));
  font-weight: 600;
}

/* 透镜滑行时由 WebGL 前景层按透镜轮廓裁切着色，底部原文字临时退回未选中色 */
[data-glass-host][data-glass-traveling] .lg-navbar__item--active {
  color: rgb(var(--s-on-surface-variant) / 0.72);
}

[data-glass-host][data-glass-moving] .lg-navbar__item {
  transition: none;
}

.lg-navbar__fallback-thumb {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 3px;
  border-radius: 9999px;
  background-color: rgb(var(--s-on-surface) / 0.11);
  pointer-events: none;
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}

.lg-navbar__highlight {
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  background-color: rgb(var(--s-on-surface) / 0.11);
  pointer-events: none;
}

[data-glass-host][data-glass-moving] .lg-navbar__highlight {
  opacity: 0;
}

.lg-navbar__icon,
.lg-navbar__label {
  position: relative;
  z-index: 20;
  color: inherit;
  pointer-events: none;
}

.lg-navbar__label {
  display: block;
  font-size: 0.75rem;
  line-height: 1;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
