<script setup lang="ts">
import { settingsSchema } from "@/settings/schema";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import { useSettingsStore } from "@/stores/settings";
import { openExternal } from "@/utils/url";
import { REPO_URL, REPO_NAME, IS_APPX } from "@/utils/config";
import { appVersion } from "@/services/appVersion";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { filterSectionsByPlatform } from "@/settings/platformFilter";

const { initialCategory, initialHighlight, rememberCategory } = useSettingsDialog();
const { useMobileLayout, isPhoneLandscape } = useResponsiveLayout();

/**
 * 是否使用「菜单抽屉」形态。
 *
 * 手机竖屏空间窄，菜单按抽屉展开、选中后切到内容页；
 * 手机横屏宽度足够，改为左右分栏（菜单 + 内容同屏），避免半屏空白。
 */
const useDrawerMenu = computed(() => useMobileLayout.value && !isPhoneLandscape.value);

const settings = useSettingsStore();
settings.syncSystem();
const liquidGlassEnabled = computed(() => settings.appearance.advancedEffects);
const { t } = useI18n();

const activeId = ref(initialCategory.value);
const highlightKey = ref(initialHighlight.value);
const scrollRef = ref<HTMLElement>();
const isSearchActive = ref(false);
const showMobileMenu = ref(true);

const activeCategory = computed(() => settingsSchema.find((c) => c.id === activeId.value));

/** 按平台过滤 section 与其 items（含子项），统一收敛到 platformFilter */
const visibleSections = computed(() =>
  filterSectionsByPlatform(activeCategory.value?.sections ?? []),
);

/** 计算每个 section 的全局起始索引 */
const sectionStartIndices = computed(() => {
  const indices: number[] = [];
  let idx = 0;
  for (const sec of visibleSections.value) {
    indices.push(idx);
    idx += 1 + sec.items.length;
  }
  return indices;
});

const onCategorySelect = (id: string) => {
  activeId.value = id;
  highlightKey.value = undefined;
  rememberCategory(id);
  if (useDrawerMenu.value) {
    showMobileMenu.value = false;
  }
  nextTick(() => scrollRef.value?.scrollTo({ top: 0 }));
};

const onSearchSelect = (categoryId: string, itemKey: string) => {
  highlightKey.value = itemKey;
  if (activeId.value !== categoryId) {
    activeId.value = categoryId;
  }
  if (useDrawerMenu.value) {
    showMobileMenu.value = false;
  }
  nextTick(() => {
    setTimeout(() => {
      const el = document.getElementById(`setting-${itemKey}`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      setTimeout(() => {
        highlightKey.value = undefined;
      }, 2500);
    }, 100);
  });
};

onMounted(() => {
  if (initialHighlight.value) {
    onSearchSelect(initialCategory.value, initialHighlight.value);
  }
});
</script>

<template>
  <div
    class="relative flex h-full overflow-hidden rounded-xl"
    :class="{ 'flex-col': useDrawerMenu }"
  >
    <!-- 移动端遮罩层 -->
    <Transition name="fade">
      <div
        v-if="useDrawerMenu && showMobileMenu && !liquidGlassEnabled"
        class="absolute inset-0 z-1 bg-black/40"
        @click="showMobileMenu = false"
      />
    </Transition>
    <!-- 左侧 -->
    <div
      v-show="!useDrawerMenu || showMobileMenu"
      class="shrink-0 flex flex-col"
      :class="[
        liquidGlassEnabled
          ? useDrawerMenu
            ? 'bg-transparent'
            : 'bg-on-surface/4 border-r border-r-solid border-r-on-surface/6'
          : 'bg-surface-panel',
        useDrawerMenu
          ? 'absolute left-0 top-0 bottom-0 z-2 w-full p-5 shadow-lg'
          : isPhoneLandscape
            ? 'w-56 p-4'
            : 'w-70 p-5',
      ]"
    >
      <div class="mb-5 px-1">
        <h2 class="text-[22px] leading-tight font-bold mb-1">
          {{ t("settings.title") }}
        </h2>
        <p class="text-xs text-on-surface-variant/70">
          {{ t("settings.subtitle") }}
        </p>
      </div>

      <!-- 搜索 -->
      <SettingsSearch
        class="mb-4"
        @select="onSearchSelect"
        @active-change="isSearchActive = $event"
      />

      <!-- 菜单 -->
      <Transition name="fade">
        <div v-show="!isSearchActive" class="flex-1 min-h-0 overflow-y-auto -mr-5 pr-5">
          <SettingsMenu
            :categories="settingsSchema"
            :active-id="activeId"
            @select="onCategorySelect"
          />
        </div>
      </Transition>

      <!-- 底部 -->
      <div class="shrink-0 mt-auto pt-4 px-1 flex flex-wrap items-center gap-1 min-w-0">
        <SButton variant="text" size="tiny" class="min-w-0" @click="openExternal(REPO_URL)">
          <template #icon><IconLucideGithub /></template>
          <span class="truncate">{{ REPO_NAME }}</span>
        </SButton>
        <STag size="tiny" class="shrink-0">v{{ appVersion }}</STag>
        <STag v-if="IS_APPX" size="tiny">{{ t("settings.storeVersion") }}</STag>
      </div>
    </div>

    <!-- 右侧 -->
    <div
      v-show="!useDrawerMenu || !showMobileMenu"
      ref="scrollRef"
      class="min-w-0 flex-1 overflow-y-auto relative"
      :class="[
        liquidGlassEnabled ? 'bg-transparent' : 'bg-surface',
        useDrawerMenu ? 'p-4' : isPhoneLandscape ? 'py-4 px-6' : 'py-6 px-8',
      ]"
    >
      <div v-if="useDrawerMenu" class="mb-4">
        <SButton variant="text" size="small" @click="showMobileMenu = true">
          <template #icon><IconLucideArrowLeft /></template>
          返回
        </SButton>
      </div>
      <div v-if="activeCategory" :key="activeCategory.id" class="animate-fade-in">
        <component :is="activeCategory.component" v-if="activeCategory.component" />
        <template v-else>
          <SettingsSection
            v-for="(sec, si) in visibleSections"
            :key="sec.id"
            :section="sec"
            :highlight-key="highlightKey"
            :start-index="sectionStartIndices[si] ?? 0"
          />
        </template>
      </div>
    </div>
  </div>
</template>
