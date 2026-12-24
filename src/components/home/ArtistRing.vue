<script setup lang="ts">
import type { CoverItem } from "@/types/artist";
import IconLucideChevronLeft from "~icons/lucide/chevron-left";
import IconLucideChevronRight from "~icons/lucide/chevron-right";

const props = defineProps<{
  /** 歌手列表 */
  items: CoverItem[];
}>();

const emit = defineEmits<{
  /** 打开指定歌手页 */
  select: [item: CoverItem];
}>();

const { t } = useI18n();

const stageRef = ref<HTMLElement | null>(null);
const stageWidth = ref(0);
const activeIndex = ref(0);
const activeItem = computed<CoverItem | null>(() => props.items[activeIndex.value] ?? null);
const count = computed(() => props.items.length);
const counterText = computed(() => {
  const total = count.value;
  const current = total ? activeIndex.value + 1 : 0;
  return `${String(current).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;
});

const itemEls: (HTMLElement | null)[] = [];
const setItemEl = (el: unknown, i: number): void => {
  itemEls[i] = el instanceof HTMLElement ? el : null;
};

/** 环形几何参数（按舞台宽度缩放） */
const getGeometry = () => {
  const width = stageWidth.value || 340;
  const wide = width >= 560;
  return {
    width,
    wide,
    radius: wide ? width * 0.46 : width * 0.62,
    project: wide ? width * 0.8 : width * 1.1,
    base: wide ? 126 : Math.min(104, Math.max(92, Math.round(width * 0.27))),
    front: wide ? 1.12 : 1.1,
  };
};

const ringStyle = computed(() => ({
  "--ring-avatar": `${getGeometry().base}px`,
}));

/** 临界阻尼弹簧参数 */
const SPRING_STIFFNESS = 95;
const SPRING_DAMPING = 2 * Math.sqrt(SPRING_STIFFNESS);
const TWO_PI = Math.PI * 2;

let position = 0;
let target = 0;
let velocity = 0;
let rafId = 0;
let lastFrame = 0;

/** 逐帧把环形投影写入 DOM，避免高频触发响应式重渲染 */
const applyFrame = (): void => {
  const n = props.items.length;
  if (!n) return;
  const g = getGeometry();
  const stepRad = TWO_PI / n;
  for (let i = 0; i < n; i++) {
    const el = itemEls[i];
    if (!el) continue;
    let theta = ((i - position) * stepRad) % TWO_PI;
    if (theta > Math.PI) theta -= TWO_PI;
    if (theta < -Math.PI) theta += TWO_PI;
    const depth = g.project / (g.project + g.radius * (1 - Math.cos(theta)));
    const u = Math.abs(theta) / stepRad;
    const frontWeight = Math.max(0, 1 - u);
    const scale = depth * (1 + (g.front - 1) * frontWeight);
    const x = Math.sin(theta) * g.radius * depth;
    const y = (1 - depth) * (g.wide ? 22 : 14);
    const blur = u <= 1 ? 1.2 * u : Math.min(1.2 + 1.6 * (u - 1), 5);
    const opacity = Math.abs(theta) <= 1.55 ? 1 : Math.max(0, 1 - (Math.abs(theta) - 1.55) / 1.1);
    el.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    el.style.zIndex = String(Math.round(depth * 1000));
    el.style.opacity = opacity.toFixed(3);
    el.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : "none";
    el.style.pointerEvents = opacity > 0.4 ? "auto" : "none";
  }
  const nearest = ((Math.round(position) % n) + n) % n;
  if (nearest !== activeIndex.value) activeIndex.value = nearest;
};

useResizeObserver(stageRef, (entries) => {
  stageWidth.value = entries[0]?.contentRect.width ?? 0;
  applyFrame();
});

const prefersReducedMotion = (): boolean =>
  document.documentElement.hasAttribute("data-reduced-motion") ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const startSpring = (): void => {
  if (rafId) return;
  lastFrame = performance.now();
  rafId = requestAnimationFrame(tick);
};

const tick = (now: number): void => {
  rafId = 0;
  const dt = Math.min((now - lastFrame) / 1000, 0.034);
  lastFrame = now;
  const sub = dt / 3;
  for (let s = 0; s < 3; s++) {
    const accel = SPRING_STIFFNESS * (target - position) - SPRING_DAMPING * velocity;
    velocity += accel * sub;
    position += velocity * sub;
  }
  applyFrame();
  if (Math.abs(target - position) < 0.0008 && Math.abs(velocity) < 0.0008) {
    position = target;
    velocity = 0;
    applyFrame();
    return;
  }
  rafId = requestAnimationFrame(tick);
};

const settleTo = (value: number): void => {
  target = value;
  if (prefersReducedMotion()) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    position = value;
    velocity = 0;
    applyFrame();
    return;
  }
  startSpring();
};

const nearestDelta = (idx: number, base: number): number => {
  const n = count.value;
  let diff = (((idx - base) % n) + n) % n;
  if (diff > n / 2) diff -= n;
  return diff;
};

const goToIndex = (idx: number): void => {
  if (count.value <= 1) return;
  settleTo(position + nearestDelta(idx, position));
};

const step = (direction: number): void => {
  if (count.value <= 1) return;
  const base = Math.round(position);
  goToIndex((((base + direction) % count.value) + count.value) % count.value);
};

let pointerId: number | null = null;
let pointerStartX = 0;
let pointerStartY = 0;
let pointerStartPos = 0;
let dragging = false;
let suppressClick = false;
let samples: { t: number; p: number }[] = [];

const onPointerDown = (event: PointerEvent): void => {
  if (count.value <= 1 || event.button !== 0) return;
  const targetEl = event.target as HTMLElement | null;
  if (targetEl?.closest(".artist-ring__controls")) return;
  pointerId = event.pointerId;
  pointerStartX = event.clientX;
  pointerStartY = event.clientY;
  pointerStartPos = position;
  dragging = false;
  samples = [{ t: performance.now(), p: position }];
};

const onPointerMove = (event: PointerEvent): void => {
  if (pointerId !== event.pointerId) return;
  const dx = event.clientX - pointerStartX;
  const dy = event.clientY - pointerStartY;
  if (!dragging) {
    if (Math.abs(dx) < 8) return;
    if (Math.abs(dx) < Math.abs(dy) * 1.2) {
      pointerId = null;
      return;
    }
    dragging = true;
    stageRef.value?.setPointerCapture(event.pointerId);
  }
  const g = getGeometry();
  const unit = Math.max(g.width * 0.3, g.wide ? 120 : 90);
  target = pointerStartPos - dx / unit;
  samples.push({ t: performance.now(), p: position });
  if (samples.length > 6) samples.shift();
  suppressClick = true;
  startSpring();
};

const finishDrag = (event: PointerEvent): void => {
  if (pointerId !== event.pointerId) return;
  const wasDragging = dragging;
  pointerId = null;
  dragging = false;
  if (!wasDragging) return;
  let velocityPerMs = 0;
  if (samples.length >= 2) {
    const first = samples[0];
    const last = samples[samples.length - 1];
    velocityPerMs = (last.p - first.p) / Math.max(last.t - first.t, 16);
  }
  const projected = target + velocityPerMs * 160;
  const base = Math.round(target);
  const clamped = base + Math.max(-2, Math.min(2, Math.round(projected) - base));
  samples = [];
  settleTo(clamped);
  window.setTimeout(() => {
    suppressClick = false;
  }, 100);
};

const onItemClick = (i: number): void => {
  if (suppressClick || dragging) return;
  if (i === activeIndex.value) {
    const item = props.items[i];
    if (item) emit("select", item);
  } else {
    goToIndex(i);
  }
};

const openCurrent = (): void => {
  if (activeItem.value) emit("select", activeItem.value);
};

const onKeydown = (event: KeyboardEvent): void => {
  const onButton = (event.target as HTMLElement | null)?.tagName === "BUTTON";
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    step(event.key === "ArrowLeft" ? -1 : 1);
  } else if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    goToIndex(event.key === "Home" ? 0 : count.value - 1);
  } else if ((event.key === "Enter" || event.key === " ") && !onButton) {
    if (activeItem.value) {
      event.preventDefault();
      emit("select", activeItem.value);
    }
  }
};

watch(
  () => props.items,
  async () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    position = 0;
    target = 0;
    velocity = 0;
    activeIndex.value = 0;
    pointerId = null;
    dragging = false;
    await nextTick();
    applyFrame();
  },
);

onMounted(() => {
  void nextTick(applyFrame);
});

onBeforeUnmount(() => {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  itemEls.length = 0;
});
</script>

<template>
  <div
    class="artist-ring"
    :style="ringStyle"
    role="group"
    :aria-label="t('home.artists.title')"
    @keydown="onKeydown"
  >
    <div class="artist-ring__top">
      <span class="artist-ring__counter" aria-hidden="true">{{ counterText }}</span>
      <div class="artist-ring__controls">
        <SButton
          variant="secondary"
          circle
          :size="30"
          :icon-size="15"
          :aria-label="t('common.prev')"
          :disabled="items.length <= 1"
          @click="step(-1)"
        >
          <template #icon><IconLucideChevronLeft /></template>
        </SButton>
        <SButton
          variant="secondary"
          circle
          :size="30"
          :icon-size="15"
          :aria-label="t('common.next')"
          :disabled="items.length <= 1"
          @click="step(1)"
        >
          <template #icon><IconLucideChevronRight /></template>
        </SButton>
      </div>
    </div>
    <div
      ref="stageRef"
      class="artist-ring__stage"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="finishDrag"
      @pointercancel="finishDrag"
      @dragstart.prevent
    >
      <button
        v-for="(item, i) in items"
        :key="item.id"
        :ref="(el) => setItemEl(el, i)"
        type="button"
        class="artist-ring__item"
        :class="{ 'is-current': i === activeIndex }"
        :aria-label="item.title"
        :aria-current="i === activeIndex ? 'true' : undefined"
        :tabindex="i === activeIndex ? 0 : -1"
        @click="onItemClick(i)"
      >
        <SImg
          :src="item.cover"
          :alt="item.title"
          cache-type="list-covers"
          class="artist-ring__cover"
        />
      </button>
    </div>
    <div class="artist-ring__footer">
      <button type="button" class="artist-ring__name" @click="openCurrent">
        {{ activeItem?.title }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.artist-ring {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 12px 16px 14px;
  border-radius: 26px;
  background-color: rgb(var(--s-surface-panel) / 0.68);
  background-image:
    radial-gradient(60% 85% at 50% 48%, rgb(var(--s-primary) / 0.12) 0%, transparent 70%),
    linear-gradient(150deg, rgb(255 255 255 / 0.35), transparent 48%);
  box-shadow:
    0 1px 2px rgb(var(--s-on-surface) / 0.025),
    0 16px 36px -26px rgb(var(--s-on-surface) / 0.35),
    inset 0 1px 0 rgb(255 255 255 / 0.6);
}

:global(html.dark .artist-ring) {
  background-color: rgb(var(--s-surface-panel) / 0.62);
  background-image:
    radial-gradient(60% 85% at 50% 48%, rgb(var(--s-primary) / 0.16) 0%, transparent 70%),
    linear-gradient(150deg, rgb(255 255 255 / 0.07), transparent 48%);
  box-shadow:
    0 1px 2px rgb(0 0 0 / 0.22),
    0 16px 36px -26px rgb(0 0 0 / 0.55),
    inset 0 1px 0 rgb(255 255 255 / 0.07);
}

.artist-ring__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 30px;
  margin-bottom: 2px;
}

.artist-ring__counter {
  padding: 3px 8px;
  border-radius: 9999px;
  background-color: rgb(var(--s-on-surface) / 0.05);
  color: rgb(var(--s-on-surface-variant) / 0.6);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.08em;
}

.artist-ring__controls {
  display: flex;
  gap: 8px;
}

.artist-ring__controls .s-button {
  background-color: rgb(var(--s-surface-panel) / 0.72);
  backdrop-filter: blur(12px);
  box-shadow:
    0 4px 12px -6px rgb(0 0 0 / 0.35),
    inset 0 1px 0 rgb(255 255 255 / 0.4);
}

:global(html.dark .artist-ring__controls .s-button) {
  background-color: rgb(var(--s-surface-panel) / 0.62);
  box-shadow:
    0 4px 12px -6px rgb(0 0 0 / 0.6),
    inset 0 1px 0 rgb(255 255 255 / 0.08);
}

.artist-ring__stage {
  position: relative;
  height: calc(var(--ring-avatar) * 1.12 + 16px);
  margin: 0 -16px;
  touch-action: pan-y;
  cursor: grab;
}

.artist-ring__item {
  position: absolute;
  top: 50%;
  left: 50%;
  width: var(--ring-avatar);
  height: var(--ring-avatar);
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
  transform: translate(-50%, -50%);
  will-change: transform, filter, opacity;
  -webkit-tap-highlight-color: transparent;
}

.artist-ring__item:focus-visible {
  outline: 2px solid rgb(var(--s-primary));
  outline-offset: 5px;
}

.artist-ring__cover {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  box-shadow:
    0 10px 24px -14px rgb(0 0 0 / 0.45),
    0 0 0 3px rgb(var(--s-surface-panel) / 0.92);
  transition: box-shadow 0.3s ease;
}

.artist-ring__item.is-current .artist-ring__cover {
  box-shadow:
    0 16px 30px -14px rgb(var(--s-primary) / 0.6),
    0 0 0 3px rgb(var(--s-primary) / 0.78);
}

.artist-ring__footer {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 24px;
  margin-top: 2px;
}

.artist-ring__name {
  max-width: 100%;
  padding: 0 8px;
  overflow: hidden;
  border: none;
  background: transparent;
  color: rgb(var(--s-on-surface));
  font-size: 15px;
  font-weight: 700;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.18s ease;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

.artist-ring__name:hover {
  color: rgb(var(--s-primary));
}

.artist-ring__name:focus-visible {
  outline: 2px solid rgb(var(--s-primary));
  outline-offset: 2px;
  border-radius: 6px;
}
</style>
