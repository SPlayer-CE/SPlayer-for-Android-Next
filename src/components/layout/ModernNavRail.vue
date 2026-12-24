<script setup lang="ts">
import { MODERN_NAV_ENTRIES, isModernNavActive } from "./modernNav";
import { useMobileSidebar } from "@/composables/useMobileSidebar";
import { useTogetherStore } from "@/stores/together";
import SLogo from "@/components/ui/SLogo.vue";
import IconLucideLayoutGrid from "~icons/lucide/layout-grid";

const props = withDefaults(
  defineProps<{
    /** 手机横屏等矮视口下使用紧凑尺寸 */
    compact?: boolean;
  }>(),
  { compact: false },
);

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
  <aside
    class="modern-rail flex flex-col shrink-0 select-none"
    :class="{ 'modern-rail--compact': props.compact }"
  >
    <button type="button" class="modern-rail__brand" aria-label="SPlayer" @click="go('/')">
      <SLogo :size="props.compact ? 26 : 30" />
    </button>

    <nav class="modern-rail__nav" role="tablist" aria-label="主导航">
      <button
        v-for="entry in MODERN_NAV_ENTRIES"
        :key="entry.key"
        type="button"
        role="tab"
        :aria-selected="isModernNavActive(route.path, entry.key)"
        class="modern-rail__item"
        :class="{ 'is-active': isModernNavActive(route.path, entry.key) }"
        @click="go(entry.key)"
      >
        <span class="modern-rail__icon">
          <component :is="entry.icon" :size="props.compact ? 20 : 22" />
        </span>
        <span class="modern-rail__label">{{ t(entry.labelKey) }}</span>
      </button>
    </nav>

    <div class="modern-rail__footer">
      <button
        type="button"
        class="modern-rail__item"
        :class="{ 'is-active': sidebarOpen }"
        :aria-label="t('nav.openSidebar')"
        @click="openSidebar"
      >
        <span class="modern-rail__icon">
          <IconLucideLayoutGrid :size="props.compact ? 20 : 22" />
          <span v-if="together.socialUnread > 0" class="modern-rail__dot" aria-hidden="true" />
        </span>
        <span class="modern-rail__label">{{ t("common.more") }}</span>
      </button>
    </div>
  </aside>
</template>

<style scoped>
/* 悬浮侧栏卡片：整高但脱离屏幕边缘，与 dock / 迷你播放栏保持同一浮层语言 */
.modern-rail {
  width: calc(var(--modern-rail-width, 104px) - 16px);
  height: auto;
  align-self: stretch;
  margin: calc(env(safe-area-inset-top, 0px) + 10px) 6px
    calc(max(var(--safe-area-bottom, 0px), 8px) + 2px) 10px;
  border-radius: 28px;
  background-color: rgb(var(--s-surface-panel) / 0.72);
  backdrop-filter: blur(24px) saturate(1.6);
  -webkit-backdrop-filter: blur(24px) saturate(1.6);
  box-shadow:
    0 12px 32px rgb(0 0 0 / 0.12),
    inset 0 1px 0 rgb(255 255 255 / 0.5);
  overflow: hidden;
  z-index: 20;
}

:global(html.dark .modern-rail) {
  background-color: rgb(var(--s-surface-panel) / 0.7);
  box-shadow:
    0 12px 32px rgb(0 0 0 / 0.45),
    inset 0 1px 0 rgb(255 255 255 / 0.07);
}

.modern-rail__brand {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 50px;
  height: 50px;
  margin: 8px auto 6px;
  border: none;
  border-radius: 18px;
  background-color: rgb(var(--s-primary) / 0.1);
  cursor: pointer;
  outline: none;
  transition: transform 0.15s ease;
  -webkit-tap-highlight-color: transparent;
}

.modern-rail__brand:active {
  transform: scale(0.92);
}

.modern-rail__nav {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  min-height: 0;
  padding: 2px 6px;
  overflow-y: auto;
  scrollbar-width: none;
}

.modern-rail__nav::-webkit-scrollbar {
  display: none;
}

.modern-rail__footer {
  display: flex;
  flex-direction: column;
  padding: 4px 6px 8px;
}

.modern-rail__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 100%;
  min-width: 0;
  min-height: 54px;
  padding: 5px 2px;
  border: none;
  border-radius: 18px;
  background: transparent;
  color: rgb(var(--s-on-surface-variant) / 0.7);
  cursor: pointer;
  outline: none;
  transition:
    color 0.18s ease,
    background-color 0.18s ease;
  -webkit-tap-highlight-color: transparent;
}

.modern-rail__item:active {
  background-color: rgb(var(--s-on-surface) / 0.06);
}

.modern-rail__item.is-active {
  color: rgb(var(--s-primary));
  background-color: rgb(var(--s-primary) / 0.12);
}

.modern-rail__icon {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.modern-rail__label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  line-height: 1.1;
  font-weight: 500;
}

.modern-rail__item.is-active .modern-rail__label {
  font-weight: 600;
}

.modern-rail__dot {
  position: absolute;
  top: -2px;
  right: -5px;
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  background-color: rgb(var(--s-primary));
}

.modern-rail--compact .modern-rail__brand {
  width: 44px;
  height: 44px;
  margin: 6px auto 4px;
  border-radius: 16px;
}

.modern-rail--compact .modern-rail__nav {
  gap: 2px;
  padding: 2px 6px;
}

.modern-rail--compact .modern-rail__footer {
  padding: 2px 6px 6px;
}

.modern-rail--compact .modern-rail__item {
  min-height: 46px;
  gap: 2px;
  padding: 3px 2px;
  border-radius: 15px;
}

.modern-rail--compact .modern-rail__label {
  font-size: 11px;
}
</style>
