<script setup lang="ts">
import { drawTrack, scaleOptics } from "@/lib/liquid-glass/controls/draw";
import {
  PRESS,
  pressedLens,
  saturate,
  sliderOptics,
  stepSpring,
  type Spring,
} from "@/lib/liquid-glass/controls/physics";
import { useGlassCanvas } from "@/lib/liquid-glass/controls/useGlassCanvas";

const props = withDefaults(
  defineProps<{
    modelValue?: boolean;
    disabled?: boolean;
  }>(),
  {
    modelValue: false,
    disabled: false,
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: boolean];
}>();

const TRACK = { w: 137, h: 60 };
const KNOB = { w: 81, h: 51 };
const PAD = (TRACK.h - KNOB.h) / 2;
const MARGIN = { x: 60, top: 50, bottom: 130 };
const HEIGHT = 26;
const LENS_SCALE = 1.55;
const REFRACTION = 26;
const KNOB_BOUNCE = 0.3;
const FLICK = { speed: 0.11, window: 80 };
/** 触摸轻点抖动阈值（CSS 像素），过小会把单击误判为拖动导致无法切换 */
const DRAG_THRESHOLD = 8;

const unit = HEIGHT / TRACK.h;
const w = TRACK.w * unit;
const h = TRACK.h * unit;
const travel = TRACK.w - KNOB.w - PAD * 2;

const sim = {
  pos: { x: props.modelValue ? 1 : 0, v: 0 } as Spring,
  press: { x: 0, v: 0 } as Spring,
  pressed: false,
  dragPos: null as number | null,
};

let drag: {
  id: number;
  startX: number;
  startClientX: number;
  startPos: number;
  moved: boolean;
  trail: { x: number; t: number }[];
} | null = null;
let pointerToggled = false;

const getPrimaryColor = (): string => {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--s-primary").trim();
  if (!raw) return "#fe7971";
  const parts = raw.split(/\s+/).map(Number);
  if (parts.length >= 3 && parts.every((n) => !Number.isNaN(n))) {
    return `rgb(${parts[0]}, ${parts[1]}, ${parts[2]})`;
  }
  return raw;
};

const canvasRef = ref<HTMLCanvasElement | null>(null);
const { invalidate } = useGlassCanvas(canvasRef, () => ({
  width: (TRACK.w + MARGIN.x * 2) * unit,
  height: (TRACK.h + MARGIN.top + MARGIN.bottom) * unit,
  unit,
  cursorLight: true,
  step(dt, reduced) {
    const target = sim.dragPos ?? (props.modelValue ? 1 : 0);
    if (reduced) {
      sim.pos = { x: target, v: 0 };
      sim.press = { x: sim.pressed ? 1 : 0, v: 0 };
      return false;
    }
    const travelling = sim.dragPos === null && Math.abs(sim.pos.x - target) > 0.08;
    const a =
      sim.dragPos !== null
        ? stepSpring(sim.pos, target, 40, 1, dt)
        : stepSpring(sim.pos, target, 15, 1 - KNOB_BOUNCE, dt);
    const b = stepSpring(sim.press, sim.pressed || travelling ? 1 : 0, PRESS.omega, PRESS.zeta, dt);
    return a || b;
  },
  draw(bg, _fg, tokens) {
    drawTrack(bg, {
      x: MARGIN.x * unit,
      y: (MARGIN.top + TRACK.h / 2) * unit,
      length: w,
      height: h,
      fillEnd: (MARGIN.x + TRACK.w) * unit,
      track: tokens.track,
      accent: getPrimaryColor() || tokens.accent,
      fillOpacity: saturate(sim.pos.x),
    });
    const k = (KNOB.h * LENS_SCALE) / 120;
    const o = { ...scaleOptics(sliderOptics, k), refraction: REFRACTION, cornerRadius: 999 };
    const lens = pressedLens(
      sim.press.x,
      KNOB,
      { w: KNOB.w * LENS_SCALE, h: KNOB.h * LENS_SCALE },
      1,
      o,
    );
    return {
      ...lens,
      x: MARGIN.x + PAD + KNOB.w / 2 + sim.pos.x * travel,
      y: MARGIN.top + TRACK.h / 2,
      stretchX: 1,
      stretchY: 1,
      shiftX: 0,
      frostCenter: "#ffffff",
      frostEdge: "#e9ebef",
    };
  },
}));

const getZoomScale = (el: HTMLElement): number => {
  const rect = el.getBoundingClientRect();
  return w > 0 && rect.width > 0 ? rect.width / w : 1;
};

const localX = (e: PointerEvent): number => {
  const el = e.currentTarget as HTMLElement;
  return (e.clientX - el.getBoundingClientRect().left) / getZoomScale(el);
};

const onPointerDown = (e: PointerEvent): void => {
  if (props.disabled || e.button !== 0 || drag) return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  sim.pressed = true;
  const x = localX(e);
  drag = {
    id: e.pointerId,
    startX: x,
    startClientX: e.clientX,
    startPos: props.modelValue ? 1 : 0,
    moved: false,
    trail: [{ x, t: e.timeStamp }],
  };
  invalidate();
};

const onPointerMove = (e: PointerEvent): void => {
  if (!drag || e.pointerId !== drag.id) return;
  const x = localX(e);
  drag.trail.push({ x, t: e.timeStamp });
  while (drag.trail.length > 2 && e.timeStamp - drag.trail[0].t > FLICK.window) {
    drag.trail.shift();
  }
  const dx = x - drag.startX;
  if (!drag.moved && Math.abs(e.clientX - drag.startClientX) < DRAG_THRESHOLD) return;
  drag.moved = true;
  sim.dragPos = saturate(drag.startPos + dx / (travel * unit));
  invalidate();
};

const onPointerUp = (e: PointerEvent): void => {
  if (drag && e.pointerId !== drag.id) return;
  const currentDrag = drag;
  drag = null;
  sim.pressed = false;
  if (!currentDrag) return;
  if (e.type === "pointercancel") {
    sim.dragPos = null;
    invalidate();
    return;
  }
  const first = currentDrag.trail[0];
  const span = e.timeStamp - first.t;
  const speed = span > 0 && span <= FLICK.window * 2 ? (localX(e) - first.x) / span : 0;
  const next = !currentDrag.moved
    ? !props.modelValue
    : Math.abs(speed) >= FLICK.speed
      ? speed > 0
      : (sim.dragPos ?? 0) > 0.5;
  sim.dragPos = null;
  pointerToggled = true;
  emit("update:modelValue", next);
  invalidate();
};

const onKeyDown = (e: KeyboardEvent): void => {
  if (props.disabled) return;
  if (e.key === " " || e.key === "Enter") {
    e.preventDefault();
    emit("update:modelValue", !props.modelValue);
  }
};

const onClick = (): void => {
  if (pointerToggled) {
    pointerToggled = false;
    return;
  }
  if (!props.disabled) emit("update:modelValue", !props.modelValue);
};

watch(
  () => props.modelValue,
  () => invalidate(),
);
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue"
    :disabled="disabled"
    class="relative inline-flex shrink-0 cursor-pointer touch-none rounded-full border-none bg-transparent p-0 outline-none disabled:cursor-not-allowed disabled:opacity-40"
    :style="{ width: `${w}px`, height: `${h}px` }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @keydown="onKeyDown"
    @click="onClick"
  >
    <canvas
      ref="canvasRef"
      aria-hidden="true"
      class="pointer-events-none absolute"
      :style="{
        left: `${-MARGIN.x * unit}px`,
        top: `${-MARGIN.top * unit}px`,
        width: `${(TRACK.w + MARGIN.x * 2) * unit}px`,
        height: `${(TRACK.h + MARGIN.top + MARGIN.bottom) * unit}px`,
      }"
    />
  </button>
</template>
