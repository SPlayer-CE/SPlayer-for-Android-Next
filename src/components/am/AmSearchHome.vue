<script setup lang="ts">
import { useDataStore } from "@/stores/data";
import { getHotSearches, type HotSearchItem } from "@/apis/search/hot";
import IconLucideSearch from "~icons/lucide/search";
import IconLucideTrash2 from "~icons/lucide/trash-2";

const { t } = useI18n();
const router = useRouter();
const data = useDataStore();

const query = ref("");
const hotItems = ref<HotSearchItem[]>([]);

onMounted(() => {
  void getHotSearches()
    .then((list) => {
      hotItems.value = list;
    })
    .catch(() => {});
});

const categories = computed(() => [
  {
    key: "mandopop",
    label: t("am.search.cats.mandopop"),
    bg: "linear-gradient(135deg,#22c55e,#15803d)",
    word: "华语流行",
  },
  {
    key: "pop",
    label: t("am.search.cats.pop"),
    bg: "linear-gradient(135deg,#f472b6,#db2777)",
    word: "Pop",
  },
  {
    key: "kpop",
    label: t("am.search.cats.kpop"),
    bg: "linear-gradient(135deg,#ec4899,#be185d)",
    word: "K-Pop",
  },
  {
    key: "hiphop",
    label: t("am.search.cats.hiphop"),
    bg: "linear-gradient(135deg,#60a5fa,#1d4ed8)",
    word: "Hip-Hop",
  },
  {
    key: "dance",
    label: t("am.search.cats.dance"),
    bg: "linear-gradient(135deg,#34d399,#047857)",
    word: "Dance",
  },
  {
    key: "rock",
    label: t("am.search.cats.rock"),
    bg: "linear-gradient(135deg,#fb923c,#c2410c)",
    word: "Rock",
  },
  {
    key: "jpop",
    label: t("am.search.cats.jpop"),
    bg: "linear-gradient(135deg,#a78bfa,#6d28d9)",
    word: "J-Pop",
  },
  {
    key: "chill",
    label: t("am.search.cats.chill"),
    bg: "linear-gradient(135deg,#94a3b8,#475569)",
    word: "Chill",
  },
]);

const submit = (word: string): void => {
  const w = word.trim();
  if (!w) return;
  data.addSearchHistory(w);
  router.push({ name: "search", query: { q: w } });
};
</script>

<template>
  <div class="am-flow-page">
    <AmPageHeader :title="t('am.nav.search')" />

    <!-- 大号胶囊搜索框 -->
    <div class="px-5 mb-6">
      <SInput
        v-model="query"
        round
        size="large"
        clearable
        class="am-big-search w-full h-12 text-[15px]"
        :placeholder="t('am.search.placeholder')"
        @keydown.enter="submit(query)"
      >
        <template #prefix>
          <IconLucideSearch class="size-5 text-on-surface-variant/60 shrink-0" />
        </template>
      </SInput>
      <button
        v-if="query.trim()"
        type="button"
        class="mt-3 w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border-none bg-on-surface/5 text-left text-primary text-sm font-medium cursor-pointer"
        @click="submit(query)"
      >
        <IconLucideSearch class="size-4 shrink-0" />
        <span class="truncate">{{ t("nav.searchGoto", { keyword: query.trim() }) }}</span>
      </button>
    </div>

    <!-- 输入时显示热搜，方便直接点选 -->
    <section v-if="!query.trim() && data.searchHistory.length > 0" class="px-5 mb-6">
      <div class="flex items-center justify-between mb-3">
        <span class="text-xs font-medium text-on-surface-variant">
          {{ t("am.search.history") }}
        </span>
        <button
          type="button"
          class="size-8 rounded-full inline-flex items-center justify-center border-none bg-transparent text-on-surface-variant cursor-pointer"
          :aria-label="t('am.search.clear')"
          @click="data.clearSearchHistory()"
        >
          <IconLucideTrash2 class="size-4" />
        </button>
      </div>
      <div class="flex flex-wrap gap-2">
        <STag
          v-for="word in data.searchHistory.slice(0, 10)"
          :key="word"
          type="default"
          round
          class="max-w-40 cursor-pointer"
          @click="submit(word)"
        >
          <span class="truncate">{{ word }}</span>
        </STag>
      </div>
    </section>

    <section v-if="query.trim() && hotItems.length > 0" class="px-5 mb-6">
      <div class="flex flex-col">
        <button
          v-for="(item, idx) in hotItems.slice(0, 8)"
          :key="`hot-${item.keyword}`"
          type="button"
          class="h-11 flex items-center gap-3 border-none bg-transparent text-left border-b border-on-surface/8 cursor-pointer"
          @click="submit(item.keyword)"
        >
          <span class="w-5 text-center text-xs font-semibold text-on-surface-variant/50">
            {{ idx + 1 }}
          </span>
          <span class="flex-1 truncate text-sm text-on-surface">{{ item.keyword }}</span>
        </button>
      </div>
    </section>

    <!-- 浏览分类彩色宫格 -->
    <section v-if="!query.trim()" class="px-5">
      <h2 class="text-base font-semibold text-on-surface mb-3">{{ t("am.search.categories") }}</h2>
      <div class="grid grid-cols-2 gap-3.5">
        <button
          v-for="cat in categories"
          :key="cat.key"
          type="button"
          class="relative h-[88px] rounded-xl overflow-hidden border-none cursor-pointer p-3 text-left flex items-end"
          :style="{ background: cat.bg }"
          @click="submit(cat.word)"
        >
          <span
            class="text-white text-lg font-bold leading-tight tracking-tight drop-shadow-[0_1px_3px_rgba(0,0,0,0.25)]"
          >
            {{ cat.label }}
          </span>
        </button>
      </div>
    </section>
  </div>
</template>
