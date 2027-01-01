<script setup lang="ts">
import { AM_NAV_ITEMS, isAmNavActive } from "./amNav";
import { useSettingsStore } from "@/stores/settings";
import GlassLens from "@/components/layout/GlassLens.vue";

const route = useRoute();
const router = useRouter();
const settings = useSettingsStore();
const { t } = useI18n();

/** 高级视觉效果开启时底栏使用液态玻璃透镜切换 */
const liquidGlassEnabled = computed(() => settings.appearance.advancedEffects);
const activePath = computed(
  () => AM_NAV_ITEMS.find((item) => isAmNavActive(route.path, item.path))?.path ?? "/",
);

const go = (path: string): void => {
  if (route.path !== path) router.push(path);
};
</script>

<template>
  <!-- 挂载到 #app 跟随整体界面缩放 -->
  <Teleport to="#app">
    <nav
      class="am-bottom-nav"
      :class="{ 'is-liquid-glass': liquidGlassEnabled }"
      role="tablist"
      :aria-label="t('am.nav.home')"
      :data-glass-host="liquidGlassEnabled ? '' : undefined"
      @contextmenu.prevent
    >
      <GlassLens v-if="liquidGlassEnabled" :value="activePath" />
      <button
        v-for="item in AM_NAV_ITEMS"
        :key="item.path"
        type="button"
        role="tab"
        :aria-selected="activePath === item.path"
        class="am-bottom-nav__item"
        :class="{ 'is-active': activePath === item.path }"
        @click="go(item.path)"
      >
        <span
          v-if="liquidGlassEnabled && activePath === item.path"
          aria-hidden="true"
          data-glass-highlight=""
          class="am-bottom-nav__highlight"
        />
        <component :is="item.icon" class="am-bottom-nav__icon" />
        <span class="am-bottom-nav__label truncate">{{ t(item.labelKey) }}</span>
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
  position: relative;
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
  transition: color 0.18s ease;
}

.am-bottom-nav__item.is-active {
  color: rgb(var(--s-primary));
}

.am-bottom-nav__item.is-active .am-bottom-nav__label {
  font-weight: 600;
}

.am-bottom-nav__icon {
  position: relative;
  z-index: 20;
  width: 25px;
  height: 25px;
  flex-shrink: 0;
}

.am-bottom-nav__label {
  position: relative;
  z-index: 20;
}

.am-bottom-nav__highlight {
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  background-color: rgb(var(--s-primary) / 0.12);
  pointer-events: none;
}

/* 透镜滑行时由画布按透镜轮廓裁切着色，底部原文字退回未选中色 */
.am-bottom-nav[data-glass-traveling] .am-bottom-nav__item.is-active {
  color: rgb(var(--s-on-surface) / 0.78);
}

.am-bottom-nav[data-glass-moving] .am-bottom-nav__item {
  transition: none;
}

.am-bottom-nav[data-glass-moving] .am-bottom-nav__highlight {
  opacity: 0;
}
</style>
