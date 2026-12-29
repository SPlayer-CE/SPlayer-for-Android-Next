<script setup lang="ts">
import { useDataStore } from "@/stores/data";

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const data = useDataStore();

const query = ref(typeof route.query.q === "string" ? route.query.q : "");

watch(
  () => route.query.q,
  (q) => {
    query.value = typeof q === "string" ? q : "";
  },
);

const submit = (): void => {
  const word = query.value.trim();
  if (!word) return;
  data.addSearchHistory(word);
  router.push({ name: "search", query: { q: word } });
};
</script>

<template>
  <header
    class="am-tablet-topbar shrink-0 flex items-center gap-3 px-5"
    :style="{
      height: 'calc(58px + var(--safe-area-top, 0px))',
      paddingTop: 'var(--safe-area-top, 0px)',
    }"
  >
    <div class="flex-1 max-w-[620px]">
      <SInput
        v-model="query"
        round
        size="medium"
        class="am-topbar-search w-full h-10"
        :placeholder="t('am.search.placeholder')"
        @keydown.enter="submit"
      >
        <template #prefix>
          <IconLucideSearch class="size-4 text-on-surface-variant/60 shrink-0" />
        </template>
      </SInput>
    </div>
    <div class="flex-1" />
    <AmHeaderMenu />
  </header>
</template>
