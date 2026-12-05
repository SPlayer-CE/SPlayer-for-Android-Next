<script setup lang="ts">
import {
  type BaseRenderer,
  type TitaniumRendererOptions,
  BackgroundRender as CoreBackgroundRender,
  IsolationRenderer,
  MeshGradientRenderer,
  TitaniumRenderer,
} from "@applemusic-like-lyrics/core";
import type { PlayerBgRenderer } from "@/types/settings";
import { getFftFrame, getLowFreq } from "@/services/playback";
import { acquireFft, releaseFft } from "@/services/fftCapture";
import { getBassPulse, toAmllLowFreqVolume } from "@/services/audioFeatures";
import { useSettingsStore } from "@/stores/settings";

export interface BackgroundRenderProps {
  /** 专辑封面资源 URL */
  album?: string;
  /** 是否处于播放状态，默认为 true */
  playing?: boolean;
  /** 动画流动速度，默认为 2 */
  flowSpeed?: number;
  /** 是否有歌词，默认为 true */
  hasLyric?: boolean;
  /** 帧率，默认为 30 */
  fps?: number;
  /** 渲染缩放比例，默认为 0.5 */
  renderScale?: number;
  /** 是否随低频节拍脉动（默认 false，关闭则不采集 FFT） */
  enableBeat?: boolean;
  /** 渲染器类，优先级高于 renderEngine */
  renderer?: new (...args: ConstructorParameters<typeof BaseRenderer>) => BaseRenderer;
  /** 渲染引擎标识，默认为 mesh */
  renderEngine?: PlayerBgRenderer;
  /** Titanium 渲染器专属选项，仅 titanium 引擎生效 */
  titaniumOptions?: Partial<TitaniumRendererOptions>;
}

/** 渲染引擎标识与渲染器类的映射 */
const RENDERER_MAP: Record<PlayerBgRenderer, new (canvas: HTMLCanvasElement) => BaseRenderer> = {
  mesh: MeshGradientRenderer,
  isolation: IsolationRenderer,
  titanium: TitaniumRenderer,
};

const props = withDefaults(defineProps<BackgroundRenderProps>(), {
  playing: true,
  flowSpeed: 2,
  hasLyric: true,
  fps: 30,
  renderScale: 0.5,
  enableBeat: false,
  renderer: undefined,
  renderEngine: "mesh",
  titaniumOptions: undefined,
});

const wrapperRef = ref<HTMLDivElement | null>(null);
const settings = useSettingsStore();

// 外部渲染器实例引用
const bgRenderRef = shallowRef<CoreBackgroundRender<BaseRenderer>>();

/** 当前生效的渲染器类：显式类优先，其次按引擎标识映射 */
/**
 * 渲染器能力检测：隔离 / 钛金属渲染器依赖 WebGL2 与特定能力，
 * 部分 Android WebView 不满足，命中时回退到网格渐变渲染器。
 */
const isRendererSupported = (engine: PlayerBgRenderer): boolean => {
  if (engine === "mesh") return true;
  if (engine === "isolation") return IsolationRenderer.isSupported();
  return TitaniumRenderer.isSupported();
};

/** 当前生效的渲染器类：显式类优先，其次按引擎标识映射（不受支持时回退） */
const rendererClass = computed(() => {
  if (props.renderer) return props.renderer;
  const engine = props.renderEngine ?? "mesh";
  return isRendererSupported(engine) ? RENDERER_MAP[engine] : RENDERER_MAP.mesh;
});

/** 把 Titanium 专属选项同步到底层渲染器 */
const applyRendererOptions = (): void => {
  const inner = bgRenderRef.value?.getRenderer();
  if (inner instanceof TitaniumRenderer && props.titaniumOptions) {
    inner.setOptions(props.titaniumOptions);
  }
};

/**
 * 统一同步更新属性状态到底层渲染器
 */
const updateRendererState = () => {
  const renderer = bgRenderRef.value;
  if (!renderer) return;

  if (props.album) {
    renderer.setAlbum(props.album, false);
  }
  renderer.setFPS(props.fps);
  renderer.setRenderScale(props.renderScale);
  renderer.setHasLyric(props.hasLyric);
  applyRendererOptions();
  syncRendererMotion();
};

/**
 * 同步流体背景运动状态
 */
const syncRendererMotion = () => {
  const renderer = bgRenderRef.value;
  if (!renderer) return;

  if (props.playing) {
    renderer.setStaticMode(false);
    renderer.setFlowSpeed(props.flowSpeed);
    renderer.resume();
  } else {
    renderer.setFlowSpeed(0);
    renderer.resume();
  }
};

const BASS_ATTACK = 0.45;
const BASS_DECAY = 0.14;

// 低频平滑后脉冲
let smoothedPulse = 0;
// 原生低频直传缓存
let smoothedVolume = 0;
let lastFftFrame: readonly [number[], number[]] = [[], []];

/**
 * 从最新 FFT 帧数据计算低频音量能量值 [0.0 - 1.0]
 *
 * Android 原生方案优先消费原生 lowFreq；PC 对齐方案与桌面端一致，使用 fftFrame 前端自算。
 */
const updateLowFreqVolume = () => {
  const nativeLowFreq = getLowFreq();
  if (settings.player.spectrumAlgorithm === "android" && typeof nativeLowFreq === "number") {
    // 原生已做完整处理，直接消费避免二次平滑稀释冲击感
    smoothedVolume = nativeLowFreq;
    bgRenderRef.value?.setLowFreqVolume(smoothedVolume);
    return;
  }

  const data = getFftFrame();
  if (!data || data[0].length === 0) return;
  if (data === lastFftFrame) return;
  lastFftFrame = data;

  const pulse = getBassPulse(data);
  const smoothFactor = pulse > smoothedPulse ? BASS_ATTACK : BASS_DECAY;
  smoothedPulse = smoothedPulse + smoothFactor * (pulse - smoothedPulse);

  bgRenderRef.value?.setLowFreqVolume(toAmllLowFreqVolume(smoothedPulse));
};

const { resume: resumeFftLoop, pause: pauseFftLoop } = useRafFn(updateLowFreqVolume, {
  immediate: false,
});

// 本地持有标记，保证 acquire / release 严格配对
let fftAcquired = false;

/**
 * 开始捕获 FFT 频谱数据
 */
const startFftCapture = () => {
  if (!fftAcquired) {
    acquireFft();
    fftAcquired = true;
  }
  resumeFftLoop();
};

/**
 * 停止捕获 FFT 频谱数据
 */
const stopFftCapture = () => {
  pauseFftLoop();
  if (fftAcquired) {
    releaseFft();
    fftAcquired = false;
  }
};

/**
 * 按播放状态与跳动开关同步 FFT 采集
 */
const syncFftCapture = () => {
  if (props.playing && props.enableBeat) {
    startFftCapture();
  } else {
    stopFftCapture();
    if (!props.enableBeat) {
      smoothedPulse = 0;
      lastFftFrame = [[], []];
      bgRenderRef.value?.setLowFreqVolume(1.0);
    }
  }
};

/** 创建（或重建）底层渲染器实例并附着到容器 */
const mountRenderer = (): void => {
  if (!wrapperRef.value) return;
  const previous = bgRenderRef.value;
  if (previous) {
    previous.pause();
    previous.dispose();
    previous.getElement().remove();
    bgRenderRef.value = undefined;
  }
  const instance = CoreBackgroundRender.new(rendererClass.value);
  bgRenderRef.value = instance as CoreBackgroundRender<BaseRenderer>;
  const el = instance.getElement();
  el.style.width = "100%";
  el.style.height = "100%";
  el.style.display = "block";
  wrapperRef.value.appendChild(el);
  updateRendererState();
};

onMounted(() => {
  mountRenderer();
  syncFftCapture();
});

// 切换渲染引擎时重建实例（渲染器类无法原地替换）
watch(rendererClass, () => {
  mountRenderer();
  syncFftCapture();
});

onBeforeUnmount(() => {
  stopFftCapture();

  const renderer = bgRenderRef.value;
  if (renderer) {
    // 同步释放底层 Canvas 与 WebGL 上下文，避免上下文泄漏
    renderer.pause();
    renderer.dispose();
    bgRenderRef.value = undefined;
  }
});

// 属性变化监听
watch(
  () => props.album,
  (val) => {
    if (val && bgRenderRef.value) {
      bgRenderRef.value.setAlbum(val, false);
    }
  },
);

watch(
  () => props.playing,
  () => {
    syncRendererMotion();
    syncFftCapture();
  },
);

watch(
  () => props.enableBeat,
  () => syncFftCapture(),
);

watch(
  () => props.fps,
  (val) => {
    bgRenderRef.value?.setFPS(val);
  },
);

watch(
  () => props.flowSpeed,
  (val) => {
    if (props.playing) bgRenderRef.value?.setFlowSpeed(val);
  },
);

watch(
  () => props.renderScale,
  (val) => {
    bgRenderRef.value?.setRenderScale(val);
  },
);

watch(
  () => props.hasLyric,
  (val) => {
    bgRenderRef.value?.setHasLyric(val);
  },
);

defineExpose({
  bgRender: bgRenderRef,
  wrapperEl: wrapperRef,
});
</script>

<template>
  <div ref="wrapperRef" class="background-render-wrapper" aria-hidden="true" />
</template>

<style scoped>
.background-render-wrapper {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  z-index: 0;
  pointer-events: none;
}
</style>
