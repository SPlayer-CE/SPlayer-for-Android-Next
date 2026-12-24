<script setup lang="ts">
import type { TopTrack } from "@shared/types/stats";
import type { Track } from "@shared/types/player";
import IconLucideChevronLeft from "~icons/lucide/chevron-left";
import IconLucideChevronRight from "~icons/lucide/chevron-right";
import IconLucidePlay from "~icons/lucide/play";
import IconLucideX from "~icons/lucide/x";

const props = defineProps<{
  /** 反复聆听曲目列表 */
  items: TopTrack[];
}>();

const emit = defineEmits<{
  /** 播放指定曲目 */
  play: [track: Track];
}>();

const { t } = useI18n();

/** 弧形卡组基准尺寸（沿用参考设计比例，按容器宽度等比缩放） */
const CARD_BASE_W = 292;
const CARD_RATIO = 408 / 292;
const OPEN_BASE_W = 538;
const OPEN_RATIO = 754 / 538;
const ARC_STEP_DEG = 15;
const ARC_RADIUS_BASE = 1650;

const stageRef = ref<HTMLElement | null>(null);
const stageWidth = ref(0);
useResizeObserver(stageRef, (entries) => {
  stageWidth.value = entries[0]?.contentRect.width ?? 0;
});

/** 居中卡牌序号 */
const index = ref(0);
/** 是否展开当前卡牌 */
const expanded = ref(false);
/** 拖动中的水平位移（px） */
const dragPx = ref(0);
const dragging = ref(false);
const suppressClick = ref(false);

let pointerStart: { x: number; y: number; id: number; horizontal: boolean } | null = null;
let wheelLockedAt = 0;

const count = computed(() => props.items.length);

const wrapIndex = (value: number): number => {
  const n = count.value;
  if (n <= 0) return 0;
  return ((value % n) + n) % n;
};

watch(
  () => props.items.length,
  (len) => {
    if (len === 0) {
      index.value = 0;
      expanded.value = false;
    } else if (index.value >= len) {
      index.value = len - 1;
    }
  },
);

const metrics = computed(() => {
  const width = stageWidth.value || 340;
  const scale = Math.max(width / 1920, 0.48);
  const cardW = CARD_BASE_W * scale;
  const cardH = cardW * CARD_RATIO;
  const radius = ARC_RADIUS_BASE * scale;
  const openW = Math.min(width - 32, OPEN_BASE_W * Math.max(width / 1920, 0.56));
  const openH = openW * OPEN_RATIO;
  const neighborDrop = radius * (1 - Math.cos((ARC_STEP_DEG * Math.PI) / 180));
  return {
    width,
    cardW,
    cardH,
    radius,
    openW,
    openH,
    rankStep: cardW * 0.82,
    closedHeight: Math.ceil(cardH + neighborDrop * 2 + 44),
    openHeight: Math.ceil(openH + 32),
  };
});

const dragSlots = computed(() => (expanded.value ? 0 : dragPx.value / metrics.value.rankStep));

/** 最接近的循环相对偏移，用于卡片沿弧面环状排布 */
const signedOffset = (i: number): number => {
  const n = count.value;
  if (n <= 1) return i - index.value;
  let offset = (i - index.value) % n;
  if (offset > n / 2) offset -= n;
  if (offset < -n / 2) offset += n;
  return offset;
};

const cardStyle = (i: number): Record<string, string> => {
  const m = metrics.value;
  if (expanded.value && i === index.value) {
    return {
      width: `${m.openW}px`,
      height: `${m.openH}px`,
      transform: "translate(-50%, -50%) translate(0px, 0px) rotate(0deg) rotateY(180deg)",
      zIndex: "60",
    };
  }
  const offset = signedOffset(i) + dragSlots.value;
  const angle = offset * ARC_STEP_DEG;
  const rad = (angle * Math.PI) / 180;
  const x = Math.sin(rad) * m.radius;
  const y = (1 - Math.cos(rad)) * m.radius;
  return {
    width: `${m.cardW}px`,
    height: `${m.cardH}px`,
    transform: `translate(-50%, -50%) translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${angle.toFixed(2)}deg) rotateY(0deg)`,
    zIndex: String(Math.round(50 - Math.abs(offset) * 10)),
  };
};

const cardClass = (i: number): Record<string, boolean> => {
  const offset = Math.abs(signedOffset(i));
  return {
    "is-center": i === index.value && !expanded.value,
    "is-open": expanded.value && i === index.value,
    "is-blurred": expanded.value && i !== index.value,
    "is-far": !expanded.value && offset > 2.4,
    "is-near": !expanded.value && offset > 1.5 && offset <= 2.4,
    "is-dragging": dragging.value,
  };
};

const stageHeight = computed(() =>
  expanded.value ? `${metrics.value.openHeight}px` : `${metrics.value.closedHeight}px`,
);

const artistName = (track: Track): string => track.artists.map((artist) => artist.name).join(" / ");

const step = (direction: number): void => {
  if (expanded.value || count.value <= 1) return;
  index.value = wrapIndex(index.value + direction);
};

const openCard = (i: number): void => {
  if (suppressClick.value || expanded.value) return;
  if (i !== index.value) {
    index.value = wrapIndex(i);
    return;
  }
  expanded.value = true;
};

const onStageClick = (): void => {
  if (suppressClick.value) return;
  if (expanded.value) expanded.value = false;
};

const onPointerDown = (event: PointerEvent): void => {
  if (expanded.value || count.value <= 1) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("button")) return;
  pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId, horizontal: false };
};

const onPointerMove = (event: PointerEvent): void => {
  if (!pointerStart || event.pointerId !== pointerStart.id) return;
  const dx = event.clientX - pointerStart.x;
  const dy = event.clientY - pointerStart.y;
  if (!pointerStart.horizontal) {
    if (Math.abs(dx) < 8) return;
    if (Math.abs(dx) < Math.abs(dy) * 1.2) {
      pointerStart = null;
      return;
    }
    pointerStart.horizontal = true;
    dragging.value = true;
    stageRef.value?.setPointerCapture(event.pointerId);
  }
  dragPx.value = dx;
  suppressClick.value = true;
};

const finishDrag = (event: PointerEvent): void => {
  if (!pointerStart || event.pointerId !== pointerStart.id) return;
  const wasHorizontal = pointerStart.horizontal;
  pointerStart = null;
  if (!wasHorizontal) return;
  const shift = Math.round(dragPx.value / metrics.value.rankStep);
  if (shift !== 0) index.value = wrapIndex(index.value - shift);
  dragPx.value = 0;
  dragging.value = false;
  window.setTimeout(() => {
    suppressClick.value = false;
  }, 80);
};

const onWheel = (event: WheelEvent): void => {
  if (expanded.value || count.value <= 1) return;
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey;
  if (!horizontal) return;
  event.preventDefault();
  const now = performance.now();
  if (now - wheelLockedAt < 180) return;
  const delta = event.shiftKey ? event.deltaY : event.deltaX;
  if (Math.abs(delta) < 4) return;
  wheelLockedAt = now;
  step(delta > 0 ? 1 : -1);
};

const onKeydown = (event: KeyboardEvent): void => {
  if (event.key === "Escape" && expanded.value) {
    expanded.value = false;
    return;
  }
  if (expanded.value) return;
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    step(-1);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    step(1);
  } else if (event.key === "Home") {
    event.preventDefault();
    index.value = 0;
  } else if (event.key === "End") {
    event.preventDefault();
    index.value = Math.max(0, count.value - 1);
  } else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (count.value > 0) expanded.value = true;
  }
};
</script>

<template>
  <div
    ref="stageRef"
    class="repeat-deck"
    :class="{ 'is-expanded': expanded }"
    :style="{ height: stageHeight }"
    tabindex="0"
    role="group"
    :aria-label="t('home.continue.repeatTitle')"
    @click="onStageClick"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="finishDrag"
    @pointercancel="finishDrag"
    @wheel="onWheel"
    @keydown="onKeydown"
    @dragstart.prevent
  >
    <div class="repeat-deck__dots" aria-hidden="true" />

    <div
      v-for="(item, i) in items"
      :key="`${item.track.source}:${item.track.id}`"
      class="repeat-card"
      :class="cardClass(i)"
      :style="cardStyle(i)"
      :aria-label="`${item.track.title} - ${artistName(item.track)}`"
      @click.stop="openCard(i)"
    >
      <!-- 正面：封面卡 -->
      <div class="repeat-card__face repeat-card__face--front">
        <SImg
          :src="item.track.cover"
          :alt="item.track.title"
          cache-type="list-covers"
          class="repeat-card__cover"
        />
        <div class="repeat-card__shade" aria-hidden="true" />
        <span class="repeat-card__frame" aria-hidden="true" />
        <div class="repeat-card__info">
          <div class="repeat-card__title">{{ item.track.title }}</div>
          <div class="repeat-card__artist">{{ artistName(item.track) }}</div>
        </div>
        <SButton
          v-if="i === index && !expanded"
          type="primary"
          circle
          :size="30"
          :icon-size="14"
          class="repeat-card__quick-play"
          :aria-label="t('home.hero.play')"
          @click.stop="emit('play', item.track)"
        >
          <template #icon><IconLucidePlay /></template>
        </SButton>
      </div>

      <!-- 背面：展开详情 -->
      <div class="repeat-card__face repeat-card__face--back">
        <div class="repeat-open">
          <div class="repeat-open__art">
            <SImg
              :src="item.track.cover"
              :alt="item.track.title"
              cache-type="list-covers"
              class="repeat-open__cover"
            />
            <span class="repeat-open__frame" aria-hidden="true" />
          </div>
          <div class="repeat-open__body">
            <div class="repeat-open__eyebrow">
              {{ t("home.continue.playCount", { count: item.playCount }, item.playCount) }}
            </div>
            <div class="repeat-open__title">{{ item.track.title }}</div>
            <div class="repeat-open__artist">{{ artistName(item.track) }}</div>
            <div class="repeat-open__actions">
              <SButton type="primary" round :size="38" @click.stop="emit('play', item.track)">
                <template #icon><IconLucidePlay /></template>
                {{ t("home.hero.play") }}
              </SButton>
            </div>
          </div>
        </div>
        <SButton
          variant="secondary"
          circle
          :size="30"
          :icon-size="15"
          class="repeat-open__close"
          :aria-label="t('common.close')"
          @click.stop="expanded = false"
        >
          <template #icon><IconLucideX /></template>
        </SButton>
      </div>
    </div>

    <Transition name="fade">
      <div v-if="!expanded && items.length > 1" class="repeat-deck__controls" @click.stop>
        <SButton
          variant="secondary"
          circle
          :size="32"
          :icon-size="16"
          :aria-label="t('common.prev')"
          @click="step(-1)"
        >
          <template #icon><IconLucideChevronLeft /></template>
        </SButton>
        <SButton
          variant="secondary"
          circle
          :size="32"
          :icon-size="16"
          :aria-label="t('common.next')"
          @click="step(1)"
        >
          <template #icon><IconLucideChevronRight /></template>
        </SButton>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.repeat-deck {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  border-radius: 26px;
  background-color: rgb(var(--s-surface-panel) / 0.68);
  background-image: linear-gradient(
    150deg,
    rgb(var(--s-primary) / 0.14) 0%,
    rgb(var(--s-surface-panel) / 0.6) 45%,
    rgb(var(--s-surface-panel) / 0.35) 100%
  );
  box-shadow:
    0 1px 2px rgb(var(--s-on-surface) / 0.025),
    0 16px 36px -26px rgb(var(--s-on-surface) / 0.35),
    inset 0 1px 0 rgb(255 255 255 / 0.6);
  transition: height 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  touch-action: pan-y;
  outline: none;
}

:global(html.dark .repeat-deck) {
  background-color: rgb(var(--s-surface-panel) / 0.62);
  background-image: linear-gradient(
    150deg,
    rgb(var(--s-primary) / 0.18) 0%,
    rgb(var(--s-surface-panel) / 0.62) 45%,
    rgb(var(--s-surface-panel) / 0.38) 100%
  );
  box-shadow:
    0 1px 2px rgb(0 0 0 / 0.22),
    0 16px 36px -26px rgb(0 0 0 / 0.55),
    inset 0 1px 0 rgb(255 255 255 / 0.07);
}

.repeat-deck:focus-visible {
  box-shadow:
    0 0 0 3px rgb(var(--s-primary) / 0.28),
    0 16px 36px -26px rgb(var(--s-on-surface) / 0.35);
}

.repeat-deck__dots {
  position: absolute;
  inset: 8px 0 0;
  background-image: radial-gradient(rgb(var(--s-on-surface) / 0.16) 1px, transparent 1.2px);
  background-size: 18px 18px;
  -webkit-mask-image: radial-gradient(65% 60% at 50% 44%, #000 0%, transparent 78%);
  mask-image: radial-gradient(65% 60% at 50% 44%, #000 0%, transparent 78%);
  opacity: 0.55;
  transition: opacity 0.35s ease;
  pointer-events: none;
}

.repeat-deck.is-expanded .repeat-deck__dots {
  opacity: 0;
}

.repeat-deck__controls {
  position: absolute;
  top: 10px;
  right: 12px;
  z-index: 70;
  display: flex;
  gap: 8px;
}

.repeat-deck__controls .s-button {
  background-color: rgb(var(--s-surface-panel) / 0.72);
  backdrop-filter: blur(12px);
  box-shadow:
    0 4px 12px -6px rgb(0 0 0 / 0.35),
    inset 0 1px 0 rgb(255 255 255 / 0.4);
}

:global(html.dark .repeat-deck__controls .s-button) {
  background-color: rgb(var(--s-surface-panel) / 0.62);
  box-shadow:
    0 4px 12px -6px rgb(0 0 0 / 0.6),
    inset 0 1px 0 rgb(255 255 255 / 0.08);
}

.repeat-card {
  position: absolute;
  left: 50%;
  top: 50%;
  border-radius: 18px;
  transform-style: preserve-3d;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  will-change: transform;
  transition:
    transform 0.52s cubic-bezier(0.22, 1, 0.36, 1),
    width 0.45s cubic-bezier(0.22, 1, 0.36, 1),
    height 0.45s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.35s ease,
    filter 0.35s ease;
}

.repeat-card.is-dragging {
  transition:
    opacity 0.25s ease,
    filter 0.25s ease;
  cursor: grabbing;
}

.repeat-card.is-far {
  opacity: 0;
  pointer-events: none;
}

.repeat-card.is-near {
  opacity: 0.55;
}

.repeat-card.is-blurred {
  filter: blur(6px) saturate(0.75);
  opacity: 0.45;
  pointer-events: none;
}

.repeat-card.is-open {
  cursor: default;
}

.repeat-card__face {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: 18px;
  background-color: rgb(var(--s-surface-panel));
  box-shadow:
    0 14px 28px -18px rgb(0 0 0 / 0.45),
    0 2px 6px rgb(0 0 0 / 0.12);
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}

.repeat-card__face--front {
  transform: rotateY(0deg);
}

.repeat-card__cover {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.repeat-card__shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    180deg,
    rgb(0 0 0 / 0.04) 0%,
    rgb(0 0 0 / 0.08) 42%,
    rgb(0 0 0 / 0.72) 100%
  );
  pointer-events: none;
}

.repeat-card__frame {
  position: absolute;
  inset: 6px;
  border: 1.5px solid rgb(255 255 255 / 0.72);
  border-radius: 13px;
  box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.08);
  pointer-events: none;
}

:global(html.dark .repeat-card__frame) {
  border-color: rgb(255 255 255 / 0.38);
}

.repeat-card__info {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 11px 12px;
  color: #fff;
  pointer-events: none;
}

.repeat-card__title {
  display: -webkit-box;
  padding-right: 34px;
  overflow: hidden;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.25;
  text-shadow: 0 1px 6px rgb(0 0 0 / 0.45);
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.repeat-card__artist {
  padding-right: 34px;
  overflow: hidden;
  font-size: 10px;
  line-height: 1.3;
  color: rgb(255 255 255 / 0.75);
  text-overflow: ellipsis;
  white-space: nowrap;
  text-shadow: 0 1px 4px rgb(0 0 0 / 0.4);
}

.repeat-card__quick-play {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 2;
  box-shadow: 0 6px 14px -6px rgb(0 0 0 / 0.5);
}

.repeat-card__face--back {
  display: flex;
  flex-direction: column;
  padding: 10px;
  color: rgb(var(--s-on-surface));
  background: linear-gradient(
    160deg,
    rgb(var(--s-surface-bright)) 0%,
    rgb(var(--s-surface-panel)) 100%
  );
  transform: rotateY(180deg);
}

.repeat-card.is-open .repeat-card__face {
  box-shadow:
    0 24px 48px -20px rgb(0 0 0 / 0.5),
    0 4px 12px rgb(0 0 0 / 0.18);
}

.repeat-open {
  position: relative;
  display: grid;
  flex: 1;
  grid-template-rows: minmax(0, 1.4fr) minmax(0, 1fr);
  gap: 10px;
  min-height: 0;
}

.repeat-open__art {
  position: relative;
  min-height: 0;
  overflow: hidden;
  border-radius: 14px;
  box-shadow: 0 10px 22px -16px rgb(0 0 0 / 0.5);
}

.repeat-open__cover {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.repeat-open__frame {
  position: absolute;
  inset: 6px;
  border: 1.5px solid rgb(255 255 255 / 0.65);
  border-radius: 10px;
  pointer-events: none;
}

.repeat-open__body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 2px 6px 4px;
}

.repeat-open__eyebrow {
  margin-bottom: 4px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: rgb(var(--s-on-surface-variant) / 0.7);
}

.repeat-open__title {
  display: -webkit-box;
  overflow: hidden;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.25;
  color: rgb(var(--s-on-surface));
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.repeat-open__artist {
  margin-top: 3px;
  overflow: hidden;
  font-size: 12px;
  color: rgb(var(--s-on-surface-variant) / 0.78);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repeat-open__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: auto;
}

.repeat-open__close {
  position: absolute;
  top: -2px;
  right: -2px;
  z-index: 4;
  backdrop-filter: blur(10px);
  box-shadow: 0 4px 12px -6px rgb(0 0 0 / 0.35);
}

@media (prefers-reduced-motion: reduce) {
  .repeat-deck,
  .repeat-card {
    transition-duration: 0.01ms;
  }
}

:global(html[data-reduced-motion] .repeat-deck),
:global(html[data-reduced-motion] .repeat-card) {
  transition-duration: 0.01ms !important;
}
</style>
