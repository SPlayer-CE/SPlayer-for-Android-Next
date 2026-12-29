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
  <!-- 挂载到 #app 跟随整体界面缩放 -->
  <Teleport to="#app">
    <nav class="am-bottom-nav" role="tablist" :aria-label="t('am.nav.home')" @contextmenu.prevent>
      <button
        v-for="item in AM_NAV_ITEMS"
        :key="item.path"
        type="button"
        role="tab"
        :aria-selected="isAmNavActive(route.path, item.path)"
        class="am-bottom-nav__item"
        :class="{ 'is-active': isAmNavActive(route.path, item.path) }"
        @click="go(item.path)"
      >
        <component :is="item.icon" class="am-bottom-nav__icon" />
        <span class="truncate">{{ t(item.labelKey) }}</span>
      </button>
    </nav>
  </Teleport>
</template>

<style scoped>
.am-bottom-nav {
  position: fixed;
  left: 16px;
  right: 16px;
  bottom: calc(var(--safe-area-bottom, 0px) + 10px);
  z-index: 50;
  height: 62px;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: center;
  padding: 4px 6px;
  border-radius: 9999px;
  background-color: var(--am-capsule-bg, rgb(var(--s-surface-panel) / 0.88));
  backdrop-filter: blur(26px) saturate(1.6);
  -webkit-backdrop-filter: blur(26px) saturate(1.6);
  box-shadow:
    0 8px 28px rgb(0 0 0 / 0.16),
    inset 0 1px 0 rgb(255 255 255 / 0.08);
  transform: translateY(var(--android-keyboard-offset, 0px));
  transition: transform 0.2s ease;
}

.am-bottom-nav__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  padding: 0 2px;
  font-size: 11px;
  line-height: 1.1;
  color: rgb(var(--s-on-surface) / 0.78);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.am-bottom-nav__item.is-active {
  color: rgb(var(--s-primary));
}

.am-bottom-nav__item.is-active > span {
  font-weight: 600;
}

.am-bottom-nav__icon {
  width: 25px;
  height: 25px;
  flex-shrink: 0;
}
</style>
