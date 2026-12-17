<script setup lang="ts">
import {
  SPRINGS,
  clamp,
  getGlassEngine,
  lerp,
  mixRgb,
  stepSpring,
  surfaceColorOf,
  type GlassView,
  type Rgb,
  type Spring,
} from "@/lib/liquid-glass/engine";
import { drawAround } from "@/lib/liquid-glass/dom-snapshot";

const props = withDefaults(
  defineProps<{
    /** 当前选中值（变化时触发透镜滑动） */
    value: string | number | null;
    disabled?: boolean;
  }>(),
  {
    disabled: false,
  },
);

const OPTION_UNITS = 80;
const OPTICS = (OPTION_UNITS * 1.35) / 120;
const TRAVEL_W = 0.12;
const TRAVEL_H = 0.35;
const HOLD_MS = 100;
const GRACE_MS = 80;

type Box = { x: number; y: number; w: number; h: number; r: number | null };

const canvasRef = ref<HTMLCanvasElement | null>(null);
let syncRef: ((slide: boolean) => void) | null = null;
let cleanupFn: (() => void) | null = null;

const svgCache = new WeakMap<Element, Map<string, HTMLImageElement>>();

const cornerOf = (el: Element, w: number, h: number): number => {
  const v = getComputedStyle(el).borderTopLeftRadius;
  return v.endsWith("%") ? (Math.min(w, h) * parseFloat(v)) / 100 : parseFloat(v) || 0;
};

const isVisibleColor = (c: string): boolean =>
  !!c && c !== "transparent" && !/rgba\(.*,\s*0\)$/.test(c) && !/\/\s*0\)$/.test(c);

function drawSvg(
  ctx: CanvasRenderingContext2D,
  el: SVGSVGElement,
  color: string,
  x: number,
  y: number,
  w: number,
  h: number,
  redraw: () => void,
): void {
  let byColor = svgCache.get(el);
  if (!byColor) svgCache.set(el, (byColor = new Map()));
  let img = byColor.get(color);
  if (!img) {
    const clone = el.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute("class");
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(w));
    clone.setAttribute("height", String(h));
    clone.style.color = color;
    img = new Image();
    img.onload = redraw;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      new XMLSerializer().serializeToString(clone),
    )}`;
    byColor.set(color, img);
  }
  if (img.complete && img.naturalWidth) ctx.drawImage(img, x, y, w, h);
}

/**
 * 将容器内的选项绘制到 back（透镜底层）与 front（选中色高亮层，按透镜轮廓裁切）
 */
function paintOptions(
  back: CanvasRenderingContext2D,
  front: CanvasRenderingContext2D,
  root: HTMLElement,
  scale: number,
  selectedColor: string,
  through: (own: string) => string,
  redraw: () => void,
): void {
  const o = root.getBoundingClientRect();
  let lang: string | undefined;
  try {
    lang = Intl.getCanonicalLocales(document.documentElement.lang)[0];
  } catch {
    lang = undefined;
  }

  const walk = (el: Element): void => {
    if (el instanceof HTMLCanvasElement || el.hasAttribute("data-glass-highlight")) return;
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden") return;

    const r = el.getBoundingClientRect();
    const x = (r.left - o.left) / scale;
    const y = (r.top - o.top) / scale;
    const rw = r.width / scale;
    const rh = r.height / scale;

    if (el instanceof SVGSVGElement) {
      if (rw < 1 || rh < 1) return;
      drawSvg(back, el, through(st.color), x, y, rw, rh, redraw);
      drawSvg(front, el, selectedColor, x, y, rw, rh, redraw);
      return;
    }

    if (st.display !== "contents" && rw > 1 && rh > 1) {
      const radius = Math.min(parseFloat(st.borderTopLeftRadius) || 0, rw / 2, rh / 2);
      if (isVisibleColor(st.backgroundColor)) {
        back.beginPath();
        back.roundRect(x, y, rw, rh, radius);
        back.fillStyle = st.backgroundColor;
        back.fill();
      }
      const bw = parseFloat(st.borderTopWidth) || 0;
      if (bw > 0 && st.borderTopStyle !== "none" && isVisibleColor(st.borderTopColor)) {
        back.beginPath();
        back.roundRect(
          x + bw / 2,
          y + bw / 2,
          rw - bw,
          rh - bw,
          Math.max(0, radius - bw / 2),
        );
        back.lineWidth = bw;
        back.strokeStyle = st.borderTopColor;
        back.stroke();
      }
    }

    for (const n of el.childNodes) {
      if (n instanceof Element) {
        walk(n);
      } else if (n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) {
        const range = document.createRange();
        range.selectNodeContents(n);
        const m = range.getBoundingClientRect();
        if (m.width / scale < 1) continue;
        const raw = n.textContent.trim();
        const text =
          st.textTransform === "uppercase"
            ? raw.toLocaleUpperCase(lang)
            : st.textTransform === "lowercase"
              ? raw.toLocaleLowerCase(lang)
              : raw;
        const textX = (m.left - o.left) / scale;
        const textTop = (m.top - o.top) / scale;
        const textH = m.height / scale;
        for (const [ctx, color] of [
          [back, through(st.color)],
          [front, selectedColor],
        ] as const) {
          ctx.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
          ctx.letterSpacing = st.letterSpacing === "normal" ? "0px" : st.letterSpacing;
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
          const mt = ctx.measureText(text);
          ctx.fillStyle = color;
          ctx.fillText(
            text,
            textX,
            textTop +
              (textH - mt.fontBoundingBoxAscent - mt.fontBoundingBoxDescent) / 2 +
              mt.fontBoundingBoxAscent,
          );
        }
      }
    }
  };

  walk(root);
}

function mountGlass(): void {
  cleanupFn?.();
  cleanupFn = null;

  const canvas = canvasRef.value;
  const root = canvas?.parentElement;
  const ctx = canvas?.getContext("2d");
  const engine = props.disabled ? null : getGlassEngine();
  if (!canvas || !root || !ctx || !engine) return;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  // 计算 #app 缩放比例（usePageZoom 会对 #app 施加 transform: scale）
  const getZoomScale = (): number =>
    root.offsetWidth > 0 ? root.getBoundingClientRect().width / root.offsetWidth : 1;

  let target: Box | null = null;
  let active = false;
  let pressed = false;
  let finger = -1;
  let byKey = false;
  let dragX: number | null = null;
  let dragY: number | null = null;
  let apart = false;
  let leaving = false;
  let holdTimer = 0;
  let graceTimer = 0;
  let fade: Animation | null = null;
  let color: Rgb = [0, 0, 0];
  let surface: Rgb = [1, 1, 1];
  let selectedColor = "white";
  let track: Rgb = [1, 1, 1];

  const luminance = (c: readonly number[]): number => {
    const [r, g, b] = c.map((v) =>
      v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4),
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  const reads = (css: string): number => {
    const c = engine.resolveColor(css);
    const a = luminance([0, 1, 2].map((i) => lerp(track[i], c[i], c[3])));
    const b = luminance(track);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };

  const through = (own: string): string => (reads(selectedColor) >= reads(own) ? selectedColor : own);

  const mx: Spring = { x: 0, v: 0 };
  const my: Spring = { x: 0, v: 0 };
  const mw: Spring = { x: 0, v: 0 };
  const mh: Spring = { x: 0, v: 0 };
  const mr: Spring = { x: 0, v: 0 };
  const press: Spring = { x: 0, v: 0 };
  const bud: Spring = { x: 1, v: 0 };

  const place = (b: Box): void => {
    mx.x = b.x;
    my.x = b.y;
    mw.x = b.w;
    mh.x = b.h;
    mr.x = b.r ?? Math.min(b.w, b.h) / 2;
    mx.v = my.v = mw.v = mh.v = mr.v = 0;
  };

  const options = () => {
    const s = getZoomScale();
    const a = root.getBoundingClientRect();
    return [...root.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"]')].map((el) => {
      const b = el.getBoundingClientRect();
      return {
        el,
        x: (b.left - a.left + b.width / 2) / s,
        y: (b.top - a.top + b.height / 2) / s,
        w: b.width / s,
        h: b.height / s,
      };
    });
  };

  const nearest = (x: number, y: number) => {
    let best: ReturnType<typeof options>[number] | null = null;
    let d = Infinity;
    for (const o of options()) {
      const dd = Math.abs(o.x - x) + Math.abs(o.y - y) * 4;
      if (dd < d) {
        d = dd;
        best = o;
      }
    }
    return best;
  };

  const stop = (): void => {
    active = false;
    press.x = press.v = 0;
    apart = leaving = false;
    bud.x = 1;
    bud.v = 0;
    fade?.cancel();
    fade = null;
    if (target) place(target);
    delete root.dataset.glassMoving;
    delete root.dataset.glassTraveling;
    view.dirty = true;
    window.setTimeout(() => {
      const el = root.querySelector("[data-glass-highlight]")?.parentElement;
      if (!active && el) selectedColor = getComputedStyle(el).color;
    }, 400);
  };

  let wasTraveling = false;
  const start = (): void => {
    if (active || !target) return;
    place(target);
    active = true;
  };

  const view: GlassView = {
    canvas,
    ctx,
    dirty: false,
    visible: false,
    step: (dt, still) => {
      if (!active || !target) return false;
      if (still) {
        stop();
        return false;
      }
      let goal: Box = target;
      if (dragX !== null) {
        const all = options();
        const near = nearest(dragX, dragY ?? my.x);
        if (near && all.length) {
          const xs = all.map((o) => o.x);
          goal = {
            x: clamp(dragX, Math.min(...xs), Math.max(...xs)),
            y: near.y,
            w: near.w,
            h: near.h,
            r: target.r,
          };
        }
      } else if (apart) {
        goal = { x: mx.x, y: my.x, w: mw.x, h: mh.x, r: target.r };
      }

      const spring = dragX !== null ? SPRINGS.drag : SPRINGS.slide;
      const a = stepSpring(mx, goal.x, spring, dt);
      const b = stepSpring(my, goal.y, spring, dt);
      const c = stepSpring(mw, goal.w, spring, dt);
      const d = stepSpring(mh, goal.h, spring, dt);
      const f = goal.r !== null && stepSpring(mr, goal.r, spring, dt);

      const traveling =
        dragX === null && Math.hypot(mx.x - goal.x, my.x - goal.y) > target.w * 0.06;
      if (wasTraveling && !traveling && !pressed && !apart && !leaving) {
        engine.light(view, { brief: true });
      }
      wasTraveling = traveling;

      const open = pressed || traveling || apart;
      if (!open || leaving) delete root.dataset.glassTraveling;
      else if ("glassMoving" in root.dataset) root.dataset.glassTraveling = "";

      const e = stepSpring(press, open ? 1 : 0, SPRINGS.press, dt);
      const g = stepSpring(bud, leaving ? 0 : 1, SPRINGS.press, dt);
      if (leaving && bud.x < 0.02) {
        stop();
        return false;
      }
      const moving = a || b || c || d || e || f || g;
      if (!moving && !pressed && !apart && !engine.lit(view)) stop();
      return moving;
    },
    lens: () => {
      if (!active || !target) return null;
      const s = clamp(bud.x, 0, 1.15);
      if (s < 0.02) return null;
      const p = clamp(press.x, -0.12, 1.15);
      const pc = clamp(press.x);
      const frost = 1 - pc;
      const padX = 16;
      const tall = Math.max(target.h, mh.x);
      const padTop = Math.round(tall * 0.3 + 6);
      const padBottom = Math.round(tall * 1.1 + 8);
      const box = root.getBoundingClientRect();
      const zoomScale = getZoomScale();
      const unit = (mh.x / OPTION_UNITS) * s;
      const swell = 1 + TRAVEL_H * p;
      const hx = (mw.x / 2) * (1 + TRAVEL_W * p) * s;
      const hy = (mh.x / 2) * swell * s;
      const bevel = lerp(OPTION_UNITS * 0.42, 62 * OPTICS, pc);
      const pill = target.r === null;
      const radius = pill ? 999 : Math.min(mr.x * swell * s, hx, hy);
      return {
        left: -padX,
        top: -padTop,
        width: root.offsetWidth + 2 * padX,
        height: root.offsetHeight + padTop + padBottom,
        unit,
        cx: padX + mx.x,
        cy: padTop + my.x,
        hx,
        hy,
        radius,
        bodyX: 0,
        bevel: pill ? bevel : Math.min(bevel, (radius / unit) * 1.2),
        band: pill ? undefined : bevel * 0.35,
        shadow: 0.12 * lerp(0.55, 1, pc),
        shadowSoftness: 34 * OPTICS * lerp(0.6, 1, pc),
        shadowOffset: 22 * OPTICS * lerp(0.5, 1, pc),
        strength: pc,
        color,
        surface,
        edgeClear: 0,
        refraction: {
          paint: (back, front) => {
            back.translate(padX, padTop);
            front.translate(padX, padTop);
            paintOptions(back, front, root, zoomScale, selectedColor, through, () => {
              view.dirty = true;
              engine.wake();
            });
          },
          refract: lerp(6, 37, pc) * OPTICS * lerp(0.06, 1, pc),
          magnify: 0.12 * pc,
          dispersion: 0.12 * pc,
          blurCenter: lerp(0.35, 4, frost),
          blurEdge: lerp(2.2, 4, frost),
          frost,
        },
        cursorLight: true,
        pointerLight: true,
        reflection: {
          height: tall,
          paint: (around, reach) => {
            drawAround(
              around,
              document.body,
              {
                left: box.left - padX * zoomScale,
                top: box.top - padTop * zoomScale,
                width: (root.offsetWidth + 2 * padX) * zoomScale,
                height: (root.offsetHeight + padTop + padBottom) * zoomScale,
              },
              reach,
              {
                skip: (el) => el === canvas || el.hasAttribute("data-glass-skip"),
                onStale: () => {
                  view.dirty = true;
                  engine.wake();
                },
              },
            );
          },
        },
        screenX: box.left + mx.x * zoomScale,
        screenY: box.top + my.x * zoomScale,
      };
    },
    drawn: () => {
      if (!active || "glassMoving" in root.dataset) return;
      root.dataset.glassMoving = "";
      root.dataset.glassTraveling = "";
    },
    lost: () => {
      clearTimeout(holdTimer);
      clearTimeout(graceTimer);
      pressed = false;
      finger = -1;
      dragX = dragY = null;
      stop();
    },
  };

  const measure = (): Box | null => {
    const hl = root.querySelector<HTMLElement>("[data-glass-highlight]");
    const el = hl?.parentElement;
    if (!hl || !el) return null;
    const s = getZoomScale();
    const a = root.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    const w = b.width / s;
    const h = b.height / s;
    if (w < 2 || h < 2) return null;

    const surf = engine.resolveColor(surfaceColorOf(root.parentElement));
    surface = [surf[0], surf[1], surf[2]];
    const t = engine.resolveColor(getComputedStyle(root).backgroundColor);
    track = [lerp(surf[0], t[0], t[3]), lerp(surf[1], t[1], t[3]), lerp(surf[2], t[2], t[3])];
    // 高亮层是半透明色，必须先与底栏底色合成再交给着色器，否则磨砂态会被画成不透明的亮白色块
    const c = engine.resolveColor(getComputedStyle(hl).backgroundColor);
    color = mixRgb(track, [c[0], c[1], c[2]], c[3]);

    const st = getComputedStyle(el);
    if (!active) selectedColor = st.color;

    let r = cornerOf(hl, w, h);
    if (st.overflowX !== "visible" || st.overflowY !== "visible") {
      r = Math.max(r, cornerOf(el, w, h));
    }
    return {
      x: (b.left - a.left) / s + w / 2,
      y: (b.top - a.top) / s + h / 2,
      w,
      h,
      r: r >= Math.min(w, h) / 2 - 0.5 ? null : r,
    };
  };

  const sync = (slide: boolean): void => {
    const keepColor = selectedColor;
    const old = target;
    const next = measure();
    const same =
      !!next &&
      !!old &&
      Math.abs(next.x - old.x) < 0.5 &&
      Math.abs(next.y - old.y) < 0.5 &&
      Math.abs(next.w - old.w) < 0.5 &&
      Math.abs(next.h - old.h) < 0.5 &&
      next.r === old.r;
    if (same) return;

    if (apart) {
      apart = leaving = false;
      clearTimeout(graceTimer);
      fade?.cancel();
      fade = null;
    }
    if (!slide || byKey || !next || !old || !view.visible || reduced.matches) {
      target = next;
      if (active && !pressed) stop();
      return;
    }
    selectedColor = keepColor;
    start();
    target = next;
    engine.wake();
  };

  syncRef = sync;
  sync(false);

  let downX = 0;
  let downY = 0;
  let moved = false;
  const localX = (e: PointerEvent): number =>
    (e.clientX - root.getBoundingClientRect().left) / getZoomScale();
  const localY = (e: PointerEvent): number =>
    (e.clientY - root.getBoundingClientRect().top) / getZoomScale();

  const appear = (): void => {
    holdTimer = 0;
    if (!pressed || active || !target || !view.visible) return;
    const x = dragX ?? downX;
    const near = nearest(x, downY);
    if (!near) return;
    const xs = options().map((o) => o.x);
    place({
      x: clamp(x, Math.min(...xs), Math.max(...xs)),
      y: near.y,
      w: near.w,
      h: near.h,
      r: target.r,
    });
    bud.x = bud.v = 0;
    press.x = 1;
    press.v = 0;
    apart = active = true;
    dragX = x;
    dragY = downY;
    const hl = root.querySelector("[data-glass-highlight]");
    fade =
      hl?.animate([{ opacity: getComputedStyle(hl).opacity }, { opacity: 0 }], {
        duration: 140,
        easing: "ease-out",
        fill: "both",
      }) ?? null;
    engine.wake();
  };

  const leave = (): void => {
    graceTimer = 0;
    if (!apart || pressed) return;
    leaving = true;
    fade?.reverse();
    engine.wake();
  };

  const onMove = (e: PointerEvent): void => {
    if (e.pointerId !== finger) return;
    const x = localX(e);
    if (!moved && Math.abs(x - downX) < 4) return;
    moved = true;
    dragX = x;
    if (holdTimer) {
      clearTimeout(holdTimer);
      appear();
    }
    engine.wake();
  };

  const onUp = (e: PointerEvent): void => {
    if (e.pointerId !== finger) return;
    finger = -1;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    clearTimeout(holdTimer);
    holdTimer = 0;
    pressed = false;
    if (moved && dragX !== null && e.type === "pointerup") {
      const near = nearest(dragX, dragY ?? my.x);
      if (near && !near.el.querySelector("[data-glass-highlight]")) {
        near.el.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
        );
        near.el.click();
      } else {
        apart = false;
      }
    }
    if (apart) {
      if (e.type === "pointercancel") leave();
      else graceTimer = window.setTimeout(leave, GRACE_MS);
    }
    dragX = dragY = null;
    engine.wake();
  };

  const onDown = (e: PointerEvent): void => {
    byKey = false;
    if (e.button !== 0 || finger !== -1 || reduced.matches || !target || !view.visible) return;
    const option =
      e.target instanceof Element ? e.target.closest('[role="radio"], [role="tab"]') : null;
    if (!option) return;
    clearTimeout(holdTimer);
    clearTimeout(graceTimer);
    if (leaving) stop();
    pressed = true;
    finger = e.pointerId;
    moved = false;
    downX = localX(e);
    downY = localY(e);
    const other =
      !active &&
      !option.querySelector("[data-glass-highlight]") &&
      !option.matches(':disabled, [aria-disabled="true"], [data-disabled]');
    if (other) holdTimer = window.setTimeout(appear, HOLD_MS);
    else start();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    engine.wake();
  };

  const onKey = (): void => {
    byKey = true;
  };

  root.addEventListener("pointerdown", onDown);
  root.addEventListener("keydown", onKey, { capture: true });
  const touchAction = root.style.touchAction;
  root.style.touchAction = "pan-y";

  const io = new IntersectionObserver(([entry]) => {
    view.visible = entry.isIntersecting;
  });
  io.observe(root);

  const ro = new ResizeObserver(() => {
    if (!active) sync(false);
  });
  ro.observe(root);
  engine.add(view);

  cleanupFn = () => {
    engine.remove(view);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    io.disconnect();
    ro.disconnect();
    root.removeEventListener("pointerdown", onDown);
    root.removeEventListener("keydown", onKey, { capture: true });
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    clearTimeout(holdTimer);
    clearTimeout(graceTimer);
    fade?.cancel();
    root.style.touchAction = touchAction;
    syncRef = null;
    delete root.dataset.glassMoving;
    delete root.dataset.glassTraveling;
  };
}

onMounted(mountGlass);
watch(
  () => props.disabled,
  () => mountGlass(),
);
watch(
  () => props.value,
  () => nextTick(() => syncRef?.(true)),
);
onBeforeUnmount(() => {
  cleanupFn?.();
  cleanupFn = null;
});
</script>

<template>
  <canvas
    ref="canvasRef"
    aria-hidden="true"
    style="position: absolute; z-index: 30; max-width: none; pointer-events: none; width: 0; height: 0"
  />
</template>

<style>
:where([data-glass-host]) {
  position: relative;
  isolation: isolate;
}
[data-glass-host] {
  -webkit-tap-highlight-color: transparent;
}
</style>
