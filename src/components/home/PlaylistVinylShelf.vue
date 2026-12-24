<script setup lang="ts">
import type { CoverItem } from "@/types/artist";
import IconLucideListMusic from "~icons/lucide/list-music";
import { extractColorFromImageUrl, hexToRgb } from "@/utils/color";

const props = defineProps<{
  /** 推荐歌单列表 */
  items: CoverItem[];
}>();

const emit = defineEmits<{
  /** 打开指定歌单 */
  select: [item: CoverItem];
}>();

const { t } = useI18n();

const stageRef = ref<HTMLElement | null>(null);
const stageWidth = ref(0);
useResizeObserver(stageRef, (entries) => {
  stageWidth.value = entries[0]?.contentRect.width ?? 0;
});

const selectedIndex = ref(0);
const count = computed(() => props.items.length);
const selected = computed<CoverItem | null>(() => props.items[selectedIndex.value] ?? null);

watch(count, (len) => {
  if (len === 0) selectedIndex.value = 0;
  else if (selectedIndex.value >= len) selectedIndex.value = len - 1;
});

const wrapIndex = (value: number): number => {
  const n = count.value;
  if (n <= 0) return 0;
  return ((value % n) + n) % n;
};

const selectOffset = (delta: number): void => {
  if (count.value <= 1) return;
  selectedIndex.value = wrapIndex(selectedIndex.value + delta);
};

/** 当前歌单封面主色，用于舞台顶部氛围色 */
const accentRgb = ref<string | null>(null);
let accentToken = 0;
watch(
  () => selected.value?.cover,
  async (url) => {
    const token = ++accentToken;
    if (!url) {
      accentRgb.value = null;
      return;
    }
    const hex = await extractColorFromImageUrl(url);
    if (token !== accentToken) return;
    accentRgb.value = hex ? hexToRgb(hex) : null;
  },
  { immediate: true },
);

const layout = computed(() => {
  const width = stageWidth.value || 340;
  const wide = width >= 560;
  const sleeve = wide
    ? Math.min(250, Math.max(190, Math.round(width * 0.27)))
    : Math.min(220, Math.max(150, Math.round(width * 0.55)));
  const spineH = wide ? 76 : 68;
  const spineW = wide ? 22 : 20;
  return { width, wide, sleeve, spineH, spineW };
});

const stageStyle = computed(() => {
  const style: Record<string, string> = {
    "--vinyl-sleeve": `${layout.value.sleeve}px`,
    "--vinyl-spine-h": `${layout.value.spineH}px`,
    "--vinyl-spine-w": `${layout.value.spineW}px`,
  };
  if (accentRgb.value) style["--vinyl-accent-rgb"] = accentRgb.value;
  return style;
});

const counterText = computed(() => {
  const total = count.value;
  const current = total ? selectedIndex.value + 1 : 0;
  return `${String(current).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;
});

const openSelected = (): void => {
  if (selected.value) emit("select", selected.value);
};

const spineCoverStyle = (item: CoverItem): Record<string, string> | undefined =>
  item.cover ? { backgroundImage: `url(${JSON.stringify(item.cover)})` } : undefined;

let suppressSpineClick = false;
let spineStart: { x: number; y: number; id: number; moved: boolean } | null = null;

const onSpineClick = (i: number): void => {
  if (suppressSpineClick) return;
  selectedIndex.value = i;
};

const onSpinePointerDown = (event: PointerEvent): void => {
  if (count.value <= 1) return;
  spineStart = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false };
};

const onSpinePointerMove = (event: PointerEvent): void => {
  if (!spineStart || event.pointerId !== spineStart.id) return;
  const dx = event.clientX - spineStart.x;
  const dy = event.clientY - spineStart.y;
  if (!spineStart.moved) {
    if (Math.abs(dx) < 12) return;
    if (Math.abs(dx) < Math.abs(dy) * 1.2) {
      spineStart = null;
      return;
    }
    spineStart.moved = true;
    (event.currentTarget as HTMLElement | null)?.setPointerCapture(event.pointerId);
  }
};

const onSpinePointerUp = (event: PointerEvent): void => {
  if (!spineStart || event.pointerId !== spineStart.id) return;
  const state = spineStart;
  spineStart = null;
  if (!state.moved) return;
  const dx = event.clientX - state.x;
  const steps = Math.max(1, Math.round(Math.abs(dx) / 64));
  selectOffset(dx < 0 ? steps : -steps);
  suppressSpineClick = true;
  window.setTimeout(() => {
    suppressSpineClick = false;
  }, 80);
};

let wheelLockedAt = 0;
const onWheel = (event: WheelEvent): void => {
  if (count.value <= 1) return;
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey;
  if (!horizontal) return;
  event.preventDefault();
  const now = performance.now();
  if (now - wheelLockedAt < 200) return;
  const delta = event.shiftKey ? event.deltaY : event.deltaX;
  if (Math.abs(delta) < 4) return;
  wheelLockedAt = now;
  selectOffset(delta > 0 ? 1 : -1);
};

const onKeydown = (event: KeyboardEvent): void => {
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    selectOffset(-1);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    selectOffset(1);
  } else if (event.key === "Home") {
    event.preventDefault();
    selectedIndex.value = 0;
  } else if (event.key === "End") {
    event.preventDefault();
    selectedIndex.value = Math.max(0, count.value - 1);
  }
};
</script>

<template>
  <div
    v-if="selected"
    ref="stageRef"
    class="vinyl-stage"
    :class="{ 'vinyl-stage--wide': layout.wide }"
    :style="stageStyle"
    role="group"
    :aria-label="t('home.recommend.title')"
    @wheel="onWheel"
    @keydown="onKeydown"
    @dragstart.prevent
  >
    <div class="vinyl-stage__tint" aria-hidden="true" />

    <div class="vinyl-head">
      <div class="vinyl-title">{{ selected.title }}</div>
      <div v-if="selected.subtitle" class="vinyl-subtitle">{{ selected.subtitle }}</div>
      <div class="vinyl-meta">
        <span class="vinyl-chip">
          <IconLucideListMusic class="size-3.5" />
          {{ t("common.totalSongs", { count: selected.trackCount }) }}
        </span>
        <span v-if="selected.badge" class="vinyl-chip">{{ selected.badge }}</span>
      </div>
    </div>

    <div class="vinyl-counter" aria-hidden="true">{{ counterText }}</div>

    <button type="button" class="vinyl-main" :aria-label="selected.title" @click="openSelected">
      <span :key="`disc-${selected.id}`" class="vinyl-disc" aria-hidden="true">
        <span class="vinyl-disc__grooves" />
        <SImg
          :src="selected.cover"
          :alt="selected.title"
          cache-type="list-covers"
          class="vinyl-label"
        />
        <span class="vinyl-disc__glare" />
        <span class="vinyl-disc__hole" />
      </span>
      <span :key="`sleeve-${selected.id}`" class="vinyl-sleeve">
        <SImg
          :src="selected.cover"
          :alt="selected.title"
          cache-type="list-covers"
          class="vinyl-sleeve__cover"
        />
        <span class="vinyl-sleeve__sheen" aria-hidden="true" />
        <span class="vinyl-sleeve__frame" aria-hidden="true" />
      </span>
    </button>

    <div class="vinyl-shelf">
      <div
        class="vinyl-spines"
        role="tablist"
        :aria-label="t('home.recommend.title')"
        @pointerdown="onSpinePointerDown"
        @pointermove="onSpinePointerMove"
        @pointerup="onSpinePointerUp"
        @pointercancel="onSpinePointerUp"
      >
        <button
          v-for="(item, i) in items"
          :key="item.id"
          type="button"
          role="tab"
          class="vinyl-spine"
          :class="{ 'is-active': i === selectedIndex }"
          :aria-selected="i === selectedIndex"
          :aria-label="item.title"
          :style="spineCoverStyle(item)"
          @click="onSpineClick(i)"
        >
          <span class="vinyl-spine__shade" aria-hidden="true" />
          <span class="vinyl-spine__text">{{ item.title }}</span>
          <span class="vinyl-spine__mark" aria-hidden="true" />
        </button>
      </div>
      <div class="vinyl-plank" aria-hidden="true" />
    </div>
  </div>
</template>

<style scoped>
.vinyl-stage {
  --vinyl-accent-rgb: var(--s-primary);
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-rows: auto auto auto;
  grid-template-areas:
    "head"
    "main"
    "shelf";
  gap: 10px;
  padding: 16px 16px 14px;
  overflow: hidden;
  border-radius: 26px;
  background-color: rgb(var(--s-surface-panel) / 0.7);
  background-image: linear-gradient(150deg, rgb(255 255 255 / 0.35), transparent 46%);
  box-shadow:
    0 1px 2px rgb(var(--s-on-surface) / 0.025),
    0 16px 36px -26px rgb(var(--s-on-surface) / 0.35),
    inset 0 1px 0 rgb(255 255 255 / 0.6);
}

:global(html.dark .vinyl-stage) {
  background-color: rgb(var(--s-surface-panel) / 0.62);
  background-image: linear-gradient(150deg, rgb(255 255 255 / 0.07), transparent 46%);
  box-shadow:
    0 1px 2px rgb(0 0 0 / 0.22),
    0 16px 36px -26px rgb(0 0 0 / 0.55),
    inset 0 1px 0 rgb(255 255 255 / 0.07);
}

.vinyl-stage--wide {
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: auto auto;
  grid-template-areas:
    "head main"
    "shelf shelf";
  column-gap: 16px;
  align-items: end;
  padding: 18px 18px 16px;
}

.vinyl-stage__tint {
  position: absolute;
  inset: 0;
  background-color: rgb(var(--vinyl-accent-rgb));
  opacity: 0.2;
  transition: background-color 0.55s ease;
  -webkit-mask-image: linear-gradient(to bottom, #000 0%, rgb(0 0 0 / 0.55) 42%, transparent 74%);
  mask-image: linear-gradient(to bottom, #000 0%, rgb(0 0 0 / 0.55) 42%, transparent 74%);
  pointer-events: none;
}

:global(html.dark .vinyl-stage__tint) {
  opacity: 0.26;
}

.vinyl-head {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  grid-area: head;
  gap: 4px;
  min-width: 0;
  padding-right: 60px;
}

.vinyl-stage--wide .vinyl-head {
  align-self: center;
}

.vinyl-title {
  display: -webkit-box;
  overflow: hidden;
  font-size: 1.1rem;
  font-weight: 800;
  line-height: 1.25;
  letter-spacing: -0.01em;
  color: rgb(var(--s-on-surface));
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.vinyl-subtitle {
  display: -webkit-box;
  overflow: hidden;
  font-size: 12px;
  line-height: 1.45;
  color: rgb(var(--s-on-surface-variant) / 0.78);
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.vinyl-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
}

.vinyl-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border-radius: 9999px;
  background-color: rgb(var(--s-on-surface) / 0.06);
  color: rgb(var(--s-on-surface-variant) / 0.78);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
}

.vinyl-counter {
  position: absolute;
  top: 14px;
  right: 16px;
  z-index: 3;
  padding: 3px 8px;
  border-radius: 9999px;
  background-color: rgb(var(--s-surface-panel) / 0.5);
  color: rgb(var(--s-on-surface-variant) / 0.6);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.08em;
  backdrop-filter: blur(8px);
}

.vinyl-main {
  position: relative;
  z-index: 2;
  display: block;
  grid-area: main;
  width: calc(var(--vinyl-sleeve) * 1.52);
  height: calc(var(--vinyl-sleeve) * 1.08);
  margin: 2px auto 0;
  padding: 0;
  border: none;
  background: transparent;
  perspective: 900px;
  cursor: pointer;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.vinyl-stage--wide .vinyl-main {
  margin: 0;
}

.vinyl-sleeve {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  width: var(--vinyl-sleeve);
  height: var(--vinyl-sleeve);
  overflow: hidden;
  border-radius: 20px;
  background-color: rgb(var(--s-surface-alt));
  box-shadow:
    0 18px 36px -20px rgb(0 0 0 / 0.52),
    0 2px 6px rgb(0 0 0 / 0.16);
  transform-origin: left center;
  animation: vinyl-sleeve-in 0.72s cubic-bezier(0.16, 1, 0.3, 1) both;
}

.vinyl-sleeve__cover {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.vinyl-sleeve__sheen {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    150deg,
    rgb(255 255 255 / 0.2) 0%,
    transparent 38%,
    rgb(0 0 0 / 0.14) 100%
  );
  pointer-events: none;
}

.vinyl-sleeve__frame {
  position: absolute;
  inset: 5px;
  border: 1px solid rgb(255 255 255 / 0.55);
  border-radius: 15px;
  pointer-events: none;
}

.vinyl-disc {
  position: absolute;
  top: calc(var(--vinyl-sleeve) * 0.06);
  left: calc(var(--vinyl-sleeve) * 0.52);
  z-index: 1;
  width: calc(var(--vinyl-sleeve) * 0.9);
  height: calc(var(--vinyl-sleeve) * 0.9);
  overflow: hidden;
  border-radius: 50%;
  background-color: #151515;
  background-image: repeating-radial-gradient(
    circle at 50% 50%,
    #161616 0 1px,
    #232323 1px 2px,
    #121212 2px 3px
  );
  box-shadow:
    0 14px 28px -16px rgb(0 0 0 / 0.55),
    0 0 0 1px rgb(0 0 0 / 0.35),
    inset 0 1px 4px rgb(255 255 255 / 0.12);
  animation: vinyl-disc-out 0.84s cubic-bezier(0.16, 1, 0.3, 1) 0.16s both;
}

.vinyl-disc__grooves {
  position: absolute;
  inset: 4%;
  border-radius: 50%;
  background: repeating-radial-gradient(
    circle at 50% 50%,
    transparent 0 2px,
    rgb(255 255 255 / 0.05) 2px 3px
  );
  pointer-events: none;
}

.vinyl-label {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 2;
  width: 38%;
  height: 38%;
  overflow: hidden;
  border-radius: 50%;
  box-shadow:
    0 0 0 2px rgb(0 0 0 / 0.45),
    inset 0 0 0 1px rgb(255 255 255 / 0.15);
  transform: translate(-50%, -50%);
}

.vinyl-disc__glare {
  position: absolute;
  inset: 0;
  z-index: 1;
  border-radius: 50%;
  background: conic-gradient(
    from 210deg,
    transparent 0deg,
    rgb(255 255 255 / 0.16) 24deg,
    transparent 60deg,
    transparent 170deg,
    rgb(255 255 255 / 0.09) 198deg,
    transparent 240deg
  );
  pointer-events: none;
}

.vinyl-disc__hole {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 3;
  width: 5%;
  height: 5%;
  min-width: 6px;
  min-height: 6px;
  border-radius: 50%;
  background: #0c0c0c;
  box-shadow: 0 0 0 1.5px rgb(255 255 255 / 0.25);
  transform: translate(-50%, -50%);
}

.vinyl-shelf {
  position: relative;
  z-index: 3;
  grid-area: shelf;
  min-width: 0;
  margin-top: 2px;
  padding-top: 16px;
}

.vinyl-spines {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-end;
  justify-content: safe center;
  gap: 4px;
  margin-bottom: -1px;
  padding: 0 2px;
  overflow-x: auto;
  overflow-y: hidden;
  touch-action: pan-y;
  scrollbar-width: none;
}

.vinyl-spines::-webkit-scrollbar {
  display: none;
}

.vinyl-spine {
  position: relative;
  flex: 0 0 auto;
  width: var(--vinyl-spine-w);
  height: var(--vinyl-spine-h);
  padding: 0;
  overflow: hidden;
  border: none;
  border-radius: 4px 4px 2px 2px;
  background-color: rgb(var(--s-surface-alt));
  background-position: center;
  background-size: cover;
  box-shadow:
    0 4px 10px -6px rgb(0 0 0 / 0.5),
    inset 1px 0 0 rgb(255 255 255 / 0.18);
  color: #fff;
  cursor: pointer;
  filter: saturate(0.82) brightness(0.86);
  transform: translateY(0);
  transition:
    transform 0.42s cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 0.3s ease,
    filter 0.3s ease;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.vinyl-spine.is-active {
  filter: saturate(1) brightness(1);
  box-shadow:
    0 10px 18px -8px rgb(0 0 0 / 0.55),
    inset 1px 0 0 rgb(255 255 255 / 0.3);
  transform: translateY(-12px);
}

@media (hover: hover) {
  .vinyl-spine:hover {
    filter: saturate(1) brightness(1);
    transform: translateY(-6px);
  }

  .vinyl-spine.is-active:hover {
    transform: translateY(-13px);
  }
}

.vinyl-spine__shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    180deg,
    rgb(255 255 255 / 0.14) 0%,
    rgb(0 0 0 / 0.05) 30%,
    rgb(0 0 0 / 0.42) 100%
  );
  pointer-events: none;
}

.vinyl-spine__text {
  position: absolute;
  top: 7px;
  left: 50%;
  z-index: 1;
  max-height: calc(var(--vinyl-spine-h) - 26px);
  overflow: hidden;
  font-size: 9px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: 0.02em;
  text-overflow: ellipsis;
  text-shadow: 0 1px 3px rgb(0 0 0 / 0.6);
  white-space: nowrap;
  writing-mode: vertical-rl;
  text-orientation: mixed;
  transform: translateX(-50%);
  pointer-events: none;
}

.vinyl-spine__mark {
  position: absolute;
  bottom: 4px;
  left: 50%;
  z-index: 1;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: rgb(255 255 255 / 0.6);
  box-shadow: 0 0 0 1px rgb(0 0 0 / 0.25);
  transform: translateX(-50%);
  pointer-events: none;
}

.vinyl-plank {
  position: relative;
  height: 7px;
  margin: 0 -2px;
  border-radius: 9999px;
  background: linear-gradient(
    180deg,
    rgb(var(--s-surface-bright) / 0.95) 0%,
    rgb(var(--s-on-surface) / 0.1) 100%
  );
  box-shadow:
    0 8px 14px -10px rgb(0 0 0 / 0.5),
    inset 0 1px 0 rgb(255 255 255 / 0.65);
}

:global(html.dark .vinyl-plank) {
  background: linear-gradient(
    180deg,
    rgb(var(--s-surface-bright) / 0.55) 0%,
    rgb(0 0 0 / 0.35) 100%
  );
  box-shadow:
    0 8px 14px -10px rgb(0 0 0 / 0.7),
    inset 0 1px 0 rgb(255 255 255 / 0.1);
}

@keyframes vinyl-sleeve-in {
  from {
    opacity: 0;
    transform: perspective(800px) rotateY(-82deg) translateX(-10px);
  }

  to {
    opacity: 1;
    transform: perspective(800px) rotateY(0deg) translateX(0);
  }
}

@keyframes vinyl-disc-out {
  from {
    opacity: 0.6;
    transform: translateX(-46%) rotate(-55deg);
  }

  to {
    opacity: 1;
    transform: translateX(0) rotate(0deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .vinyl-sleeve,
  .vinyl-disc {
    animation: none;
  }

  .vinyl-spine {
    transition: none;
  }
}

:global(html[data-reduced-motion] .vinyl-sleeve),
:global(html[data-reduced-motion] .vinyl-disc) {
  animation: none;
}

:global(html[data-reduced-motion] .vinyl-spine) {
  transition: none;
}
</style>
