<script setup lang="ts">
import { MODERN_NAV_ENTRIES, isModernNavActive } from "./modernNav";
import { useMobileSidebar } from "@/composables/useMobileSidebar";
import { useTogetherStore } from "@/stores/together";
import IconLucideLayoutGrid from "~icons/lucide/layout-grid";

const props = defineProps<{
  /** 是否同时显示悬浮播放栏：遮罩需覆盖播放栏与 dock 之间的缝隙 */
  hasPlayer?: boolean;
}>();

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { open: sidebarOpen, show: openSidebar } = useMobileSidebar();
const together = useTogetherStore();

const go = (path: string): void => {
  if (route.path !== path) router.push(path);
};
</script>

<template>
  <!-- 挂载到 #app 以跟随 usePageZoom 的整体缩放 -->
  <Teleport to="#app">
    <!-- 底部渐隐遮罩：避免列表内容从悬浮 dock 下方缝隙露出 -->
    <div
      class="modern-dock-scrim"
      :class="{ 'modern-dock-scrim--with-player': props.hasPlayer }"
      aria-hidden="true"
    />
    <nav class="modern-dock" role="tablist" aria-label="主导航" @contextmenu.prevent>
      <button
        v-for="entry in MODERN_NAV_ENTRIES"
        :key="entry.key"
        type="button"
        role="tab"
        :aria-selected="isModernNavActive(route.path, entry.key)"
        :aria-label="t(entry.labelKey)"
        class="modern-dock__item"
        :class="{ 'is-active': isModernNavActive(route.path, entry.key) }"
        @click="go(entry.key)"
      >
        <span class="modern-dock__icon">
          <component :is="entry.icon" :size="22" />
        </span>
      </button>
      <button
        type="button"
        class="modern-dock__item"
        :class="{ 'is-active': sidebarOpen }"
        :aria-label="t('nav.openSidebar')"
        @click="openSidebar"
      >
        <span class="modern-dock__icon">
          <IconLucideLayoutGrid :size="22" />
          <span v-if="together.socialUnread > 0" class="modern-dock__dot" aria-hidden="true" />
        </span>
      </button>
    </nav>
  </Teleport>
</template>

<style scoped>
.modern-dock-scrim {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  height: calc(var(--safe-area-bottom, 0px) + 44px);
  z-index: 45;
  pointer-events: none;
  background: linear-gradient(to top, var(--s-app-bg) 60%, transparent);
}

/* 播放栏与 dock 之间留有 8px 缝隙，遮罩需向上覆盖到播放栏下沿 */
.modern-dock-scrim--with-player {
  height: calc(var(--safe-area-bottom, 0px) + 108px);
  background: linear-gradient(to top, var(--s-app-bg) 85%, transparent);
}

/* 悬浮胶囊 dock：与迷你播放栏同语言，脱离屏幕边缘，避免通栏硬边 */
.modern-dock {
  position: fixed;
  left: 12px;
  right: 12px;
  bottom: calc(var(--safe-area-bottom, 0px) + 8px);
  z-index: 50;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: stretch;
  height: 56px;
  padding: 6px;
  border-radius: 28px;
  background-color: rgb(var(--s-surface-panel) / 0.82);
  backdrop-filter: blur(24px) saturate(1.7);
  -webkit-backdrop-filter: blur(24px) saturate(1.7);
  box-shadow:
    0 12px 32px rgb(0 0 0 / 0.16),
    inset 0 1px 0 rgb(255 255 255 / 0.5);
  transform: translateY(var(--android-keyboard-offset, 0px));
  user-select: none;
}

:global(html.dark .modern-dock) {
  background-color: rgb(var(--s-surface-panel) / 0.78);
  box-shadow:
    0 12px 32px rgb(0 0 0 / 0.5),
    inset 0 1px 0 rgb(255 255 255 / 0.07);
}

.modern-dock__item {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  height: 100%;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: rgb(var(--s-on-surface-variant) / 0.7);
  cursor: pointer;
  outline: none;
  transition: color 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.modern-dock__icon {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 32px;
  border-radius: 9999px;
  transition:
    background-color 0.2s ease,
    transform 0.15s ease;
}

.modern-dock__item:active .modern-dock__icon {
  transform: scale(0.9);
}

.modern-dock__item.is-active {
  color: rgb(var(--s-primary));
}

.modern-dock__item.is-active .modern-dock__icon {
  background-color: rgb(var(--s-primary) / 0.14);
}

.modern-dock__dot {
  position: absolute;
  top: 2px;
  right: 9px;
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  background-color: rgb(var(--s-primary));
}
</style>
