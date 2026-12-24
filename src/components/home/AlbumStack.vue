<script setup lang="ts">
import type { CoverItem } from "@/types/artist";
import IconLucideChevronLeft from "~icons/lucide/chevron-left";
import IconLucideChevronRight from "~icons/lucide/chevron-right";

const props = defineProps<{
  /** 新碟列表 */
  items: CoverItem[];
}>();

const emit = defineEmits<{
  /** 打开指定专辑页 */
  select: [item: CoverItem];
}>();

const { t } = useI18n();

const stageRef = ref<HTMLElement | null>(null);
const stageWidth = ref(0);
useResizeObserver(stageRef, (entries) => {
  stageWidth.value = entries[0]?.contentRect.width ?? 0;
});

const layout = computed(() => {
  const width = stageWidth.value || 340;
  const wide = width >= 560;
  const cardW = wide
    ? Math.min(190, Math.max(156, Math.round(width * 0.26)))
    : Math.min(156, Math.max(136, Math.round(width * 0.41)));
  const cardH = Math.round(cardW * 1.25);
  const dx = Math.round(cardW * 0.17);
  const dy = Math.round(cardH * 0.105);
  const slots = Math.min(4, props.items.length);
  const span = Math.max(slots, 1) - 1;
  return {
    cardW,
    cardH,
    dx,
    dy,
    slots,
    stackW: cardW + dx * span,
    stackH: cardH + dy * span,
  };
});

const deckStyle = computed(() => ({
  width: `${layout.value.stackW}px`,
  height: `${layout.value.stackH}px`,
  "--stack-card-w": `${layout.value.cardW}px`,
  "--stack-card-h": `${layout.value.cardH}px`,
}));

/** 每个固定卡片节点的堆叠位置（0 为队首）与当前内容 */
const slotPos = ref<number[]>([]);
const slotItems = ref<(CoverItem | null)[]>([]);
const cursor = ref(0);
const swapping = ref(false);
const dragSlot = ref<number | null>(null);
const dragOffset = reactive({ x: 0, y: 0 });
let swapTimer: number | undefined;
let suppressClick = false;

const count = computed(() => props.items.length);
const counterText = computed(() => {
  const total = count.value;
  const current = total ? cursor.value + 1 : 0;
  return `${String(current).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;
});

const prefersReducedMotion = (): boolean =>
  document.documentElement.hasAttribute("data-reduced-motion") ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const clearSwapTimer = (): void => {
  if (swapTimer !== undefined) {
    window.clearTimeout(swapTimer);
    swapTimer = undefined;
  }
};

const initSlots = (): void => {
  clearSwapTimer();
  swapping.value = false;
  dragSlot.value = null;
  dragOffset.x = 0;
  dragOffset.y = 0;
  const n = Math.min(4, props.items.length);
  slotPos.value = Array.from({ length: n }, (_, i) => i);
  slotItems.value = Array.from({ length: n }, (_, i) => props.items[i] ?? null);
  cursor.value = 0;
};

watch(() => props.items, initSlots, { immediate: true });

const cardStyle = (slot: number): Record<string, string> => {
  const m = layout.value;
  const pos = slotPos.value[slot] ?? 0;
  const dragging = dragSlot.value === slot;
  const ox = dragging ? dragOffset.x : 0;
  const oy = dragging ? dragOffset.y : 0;
  const x = pos * m.dx + ox;
  const y = (m.slots - 1 - pos) * m.dy + oy;
  const rotate = dragging ? ` rotate(${(0.05 * ox).toFixed(2)}deg)` : "";
  const interactive =
    !swapping.value && pos === 0 && (dragSlot.value === null || dragSlot.value === slot);
  return {
    transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) skewY(6deg)${rotate}`,
    zIndex: String(m.slots - pos),
    pointerEvents: interactive ? "auto" : "none",
  };
};

const frontSlot = (): number => slotPos.value.findIndex((p) => p === 0);

const next = (): void => {
  const n = slotPos.value.length;
  const total = count.value;
  if (n <= 1 || total <= 1 || swapping.value) return;
  const oldCursor = cursor.value;
  const oldFront = frontSlot();
  swapping.value = true;
  slotPos.value = slotPos.value.map((p) => (p + n - 1) % n);
  if (prefersReducedMotion()) {
    if (oldFront >= 0 && total > n) {
      slotItems.value[oldFront] = props.items[(oldCursor + n) % total] ?? null;
    }
    cursor.value = (oldCursor + 1) % total;
    swapping.value = false;
    return;
  }
  swapTimer = window.setTimeout(() => {
    swapTimer = undefined;
    if (oldFront >= 0 && total > n) {
      slotItems.value[oldFront] = props.items[(oldCursor + n) % total] ?? null;
    }
    cursor.value = (oldCursor + 1) % total;
    swapping.value = false;
  }, 540);
};

const prev = (): void => {
  const n = slotPos.value.length;
  const total = count.value;
  if (n <= 1 || total <= 1 || swapping.value) return;
  const oldCursor = cursor.value;
  const newCursor = (oldCursor - 1 + total) % total;
  const oldBack = slotPos.value.findIndex((p) => p === n - 1);
  if (oldBack >= 0 && total > n) {
    slotItems.value[oldBack] = props.items[newCursor] ?? null;
  }
  swapping.value = true;
  slotPos.value = slotPos.value.map((p) => (p + 1) % n);
  if (prefersReducedMotion()) {
    cursor.value = newCursor;
    swapping.value = false;
    return;
  }
  swapTimer = window.setTimeout(() => {
    swapTimer = undefined;
    cursor.value = newCursor;
    swapping.value = false;
  }, 540);
};

const openCurrent = (slot: number): void => {
  if (suppressClick || swapping.value || dragSlot.value !== null) return;
  if ((slotPos.value[slot] ?? -1) !== 0) return;
  const item = props.items[cursor.value];
  if (item) emit("select", item);
};

let dragMeta: {
  slot: number;
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastT: number;
  vx: number;
  vy: number;
} | null = null;

const onPointerDown = (event: PointerEvent, slot: number): void => {
  if (event.button !== 0 || swapping.value || (slotPos.value[slot] ?? -1) !== 0) return;
  dragSlot.value = slot;
  dragOffset.x = 0;
  dragOffset.y = 0;
  dragMeta = {
    slot,
    id: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    lastT: performance.now(),
    vx: 0,
    vy: 0,
  };
  (event.currentTarget as HTMLElement | null)?.setPointerCapture(event.pointerId);
};

const onPointerMove = (event: PointerEvent): void => {
  if (!dragMeta || dragMeta.id !== event.pointerId) return;
  const rawX = event.clientX - dragMeta.startX;
  const rawY = event.clientY - dragMeta.startY;
  const limit = Math.max(120, layout.value.cardW * 0.9);
  dragOffset.x = limit * Math.tanh(rawX / limit);
  dragOffset.y = limit * Math.tanh(rawY / limit);
  const now = performance.now();
  const dt = now - dragMeta.lastT;
  if (dt > 0) {
    const instVx = (event.clientX - dragMeta.lastX) / dt;
    const instVy = (event.clientY - dragMeta.lastY) / dt;
    dragMeta.vx = dragMeta.vx * 0.6 + instVx * 0.4;
    dragMeta.vy = dragMeta.vy * 0.6 + instVy * 0.4;
    dragMeta.lastX = event.clientX;
    dragMeta.lastY = event.clientY;
    dragMeta.lastT = now;
  }
};

const finishDrag = (event: PointerEvent, cancelled = false): void => {
  if (!dragMeta || dragMeta.id !== event.pointerId) return;
  const meta = dragMeta;
  dragMeta = null;
  const rawX = event.clientX - meta.startX;
  const rawY = event.clientY - meta.startY;
  const distance = Math.hypot(rawX, rawY);
  const speed = Math.hypot(meta.vx, meta.vy);
  const shouldSwap = !cancelled && (distance > 70 || (distance > 24 && speed > 0.6));
  dragOffset.x = 0;
  dragOffset.y = 0;
  if (shouldSwap) {
    suppressClick = true;
    window.setTimeout(() => {
      suppressClick = false;
    }, 100);
    dragSlot.value = null;
    next();
  } else {
    dragSlot.value = null;
    if (distance > 6) {
      suppressClick = true;
      window.setTimeout(() => {
        suppressClick = false;
      }, 100);
    }
  }
};

const onPointerCancel = (event: PointerEvent): void => {
  finishDrag(event, true);
};

onBeforeUnmount(() => {
  clearSwapTimer();
});
</script>

<template>
  <div
    class="album-stack"
    role="group"
    :aria-label="t('home.albums.title')"
    @keydown.left.prevent="prev"
    @keydown.right.prevent="next"
  >
    <div class="album-stack__top">
      <span class="album-stack__counter" aria-hidden="true">{{ counterText }}</span>
      <div class="album-stack__controls">
        <SButton
          variant="secondary"
          circle
          :size="30"
          :icon-size="15"
          :aria-label="t('common.prev')"
          :disabled="items.length <= 1 || swapping"
          @click="prev"
        >
          <template #icon><IconLucideChevronLeft /></template>
        </SButton>
        <SButton
          variant="secondary"
          circle
          :size="30"
          :icon-size="15"
          :aria-label="t('common.next')"
          :disabled="items.length <= 1 || swapping"
          @click="next"
        >
          <template #icon><IconLucideChevronRight /></template>
        </SButton>
      </div>
    </div>

    <div ref="stageRef" class="album-stack__stage">
      <div class="album-stack__deck" :style="deckStyle">
        <button
          v-for="(_, slot) in slotPos"
          :key="slot"
          type="button"
          class="album-stack__card"
          :class="{ 'is-dragging': dragSlot === slot }"
          :style="cardStyle(slot)"
          :tabindex="(slotPos[slot] ?? -1) === 0 ? 0 : -1"
          :aria-label="slotItems[slot]?.title"
          @pointerdown="onPointerDown($event, slot)"
          @pointermove="onPointerMove"
          @pointerup="finishDrag($event)"
          @pointercancel="onPointerCancel"
          @click="openCurrent(slot)"
        >
          <template v-if="slotItems[slot]">
            <SImg
              :src="slotItems[slot]?.cover"
              :alt="slotItems[slot]?.title"
              cache-type="list-covers"
              class="album-stack__cover"
            />
            <span class="album-stack__card-shade" aria-hidden="true" />
            <span class="album-stack__card-info">
              <span class="album-stack__card-title">{{ slotItems[slot]?.title }}</span>
              <span v-if="slotItems[slot]?.subtitle" class="album-stack__card-artist">
                {{ slotItems[slot]?.subtitle }}
              </span>
            </span>
          </template>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.album-stack {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 12px 16px 14px;
  border-radius: 26px;
  background-color: rgb(var(--s-surface-panel) / 0.68);
  background-image:
    radial-gradient(55% 80% at 54% 52%, rgb(var(--s-primary) / 0.1) 0%, transparent 72%),
    linear-gradient(150deg, rgb(255 255 255 / 0.35), transparent 48%);
  box-shadow:
    0 1px 2px rgb(var(--s-on-surface) / 0.025),
    0 16px 36px -26px rgb(var(--s-on-surface) / 0.35),
    inset 0 1px 0 rgb(255 255 255 / 0.6);
}

:global(html.dark .album-stack) {
  background-color: rgb(var(--s-surface-panel) / 0.62);
  background-image:
    radial-gradient(55% 80% at 54% 52%, rgb(var(--s-primary) / 0.15) 0%, transparent 72%),
    linear-gradient(150deg, rgb(255 255 255 / 0.07), transparent 48%);
  box-shadow:
    0 1px 2px rgb(0 0 0 / 0.22),
    0 16px 36px -26px rgb(0 0 0 / 0.55),
    inset 0 1px 0 rgb(255 255 255 / 0.07);
}

.album-stack__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 30px;
  margin-bottom: 8px;
}

.album-stack__counter {
  padding: 3px 8px;
  border-radius: 9999px;
  background-color: rgb(var(--s-on-surface) / 0.05);
  color: rgb(var(--s-on-surface-variant) / 0.6);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.08em;
}

.album-stack__controls {
  display: flex;
  gap: 8px;
}

.album-stack__controls .s-button {
  background-color: rgb(var(--s-surface-panel) / 0.72);
  backdrop-filter: blur(12px);
  box-shadow:
    0 4px 12px -6px rgb(0 0 0 / 0.35),
    inset 0 1px 0 rgb(255 255 255 / 0.4);
}

:global(html.dark .album-stack__controls .s-button) {
  background-color: rgb(var(--s-surface-panel) / 0.62);
  box-shadow:
    0 4px 12px -6px rgb(0 0 0 / 0.6),
    inset 0 1px 0 rgb(255 255 255 / 0.08);
}

.album-stack__stage {
  display: flex;
  justify-content: center;
  padding: 4px 0 2px;
}

.album-stack__deck {
  position: relative;
}

.album-stack__card {
  position: absolute;
  top: 0;
  left: 0;
  display: block;
  width: var(--stack-card-w);
  height: var(--stack-card-h);
  padding: 0;
  overflow: hidden;
  border: 4px solid rgb(var(--s-surface-bright) / 0.94);
  border-radius: 18px;
  background-color: rgb(var(--s-surface-alt));
  box-shadow:
    0 2px 4px rgb(0 0 0 / 0.12),
    0 12px 24px -14px rgb(0 0 0 / 0.4);
  color: #fff;
  text-align: left;
  cursor: pointer;
  touch-action: none;
  appearance: none;
  transform-origin: center center;
  transition: transform 0.54s cubic-bezier(0.22, 0.77, 0.23, 1);
  will-change: transform;
  -webkit-tap-highlight-color: transparent;
}

:global(html.dark .album-stack__card) {
  border-color: rgb(var(--s-surface-bright) / 0.82);
  box-shadow:
    0 2px 4px rgb(0 0 0 / 0.28),
    0 12px 24px -14px rgb(0 0 0 / 0.65);
}

.album-stack__card.is-dragging {
  cursor: grabbing;
  transition: none;
}

.album-stack__card:focus-visible {
  outline: 2px solid rgb(var(--s-primary));
  outline-offset: 3px;
}

.album-stack__cover {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.album-stack__card-shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, transparent 42%, rgb(0 0 0 / 0.72) 100%);
  pointer-events: none;
}

.album-stack__card-info {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 26px 11px 10px;
  pointer-events: none;
}

.album-stack__card-title {
  display: -webkit-box;
  overflow: hidden;
  font-size: 13px;
  font-weight: 650;
  line-height: 1.25;
  text-shadow: 0 1px 5px rgb(0 0 0 / 0.45);
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.album-stack__card-artist {
  overflow: hidden;
  font-size: 10px;
  color: rgb(255 255 255 / 0.76);
  text-overflow: ellipsis;
  white-space: nowrap;
  text-shadow: 0 1px 4px rgb(0 0 0 / 0.4);
}

@media (prefers-reduced-motion: reduce) {
  .album-stack__card {
    transition-duration: 0.01ms;
  }
}

:global(html[data-reduced-motion] .album-stack__card) {
  transition-duration: 0.01ms !important;
}
</style>
