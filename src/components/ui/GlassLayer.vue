<script setup lang="ts">
import {
  mountGlassLayer,
  type GlassDroplet,
  type GlassMaterial,
  type GlassOptics,
} from "@/lib/liquid-glass/glass-layer-core";

const props = withDefaults(
  defineProps<{
    material?: GlassMaterial;
    droplet?: GlassDroplet;
    tint?: number;
    blur?: number;
    backdrop?: string;
    live?: boolean;
    slack?: number | { x?: number; y?: number; fixedWidth?: boolean };
    except?: string;
    trigger?: string;
    disabled?: boolean;
    swell?: boolean;
    pulse?: unknown;
    pulseHold?: number;
    pull?: boolean;
    restHeight?: number;
    optics?: GlassOptics;
  }>(),
  {
    material: "clear",
    droplet: "none",
    tint: 0.6,
    blur: 0,
    backdrop: undefined,
    live: false,
    slack: 0,
    except: undefined,
    trigger: undefined,
    disabled: false,
    swell: true,
    pulse: undefined,
    pulseHold: undefined,
    pull: true,
    restHeight: undefined,
    optics: undefined,
  },
);

const canvasRef = ref<HTMLCanvasElement | null>(null);
let instance: ReturnType<typeof mountGlassLayer> | null = null;

const mount = (): void => {
  instance?.dispose();
  instance = null;
  const canvas = canvasRef.value;
  if (!canvas || props.disabled) return;
  instance = mountGlassLayer(canvas, {
    material: props.material,
    backdrop: props.backdrop,
    live: props.live,
    slack: props.slack,
    except: props.except,
    trigger: props.trigger,
    disabled: props.disabled,
    swell: props.swell,
    pull: props.pull,
    getState: () => ({
      droplet: props.droplet,
      tint: props.tint,
      blur: props.blur,
      optics: props.optics,
      restHeight: props.restHeight,
      pulseHold: props.pulseHold,
    }),
  });
};

onMounted(mount);

watch(
  () => [
    props.material,
    props.backdrop,
    props.live,
    props.except,
    props.trigger,
    props.disabled,
    props.swell,
    props.pull,
  ],
  mount,
);

watch(
  () => [props.droplet, props.tint, props.blur, props.optics, props.restHeight],
  () => instance?.poke(),
);

watch(
  () => props.droplet,
  (next, prev) => {
    if (prev && next !== prev && prev !== "none" && next !== "none") {
      instance?.nod();
    }
  },
);

watch(
  () => props.pulse,
  () => instance?.pulse(),
);

onBeforeUnmount(() => {
  instance?.dispose();
  instance = null;
});
</script>

<template>
  <canvas
    ref="canvasRef"
    aria-hidden="true"
    style="
      position: absolute;
      z-index: -1;
      max-width: none;
      pointer-events: none;
      width: 0;
      height: 0;
    "
  />
</template>

<style>
:where([data-glass-host]) {
  position: relative;
  isolation: isolate;
}
[data-glass-host],
[data-glass-anchor] {
  -webkit-tap-highlight-color: transparent;
}
[data-glass-host][data-glass-ready] {
  background: transparent !important;
  border-color: transparent !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
}
</style>
