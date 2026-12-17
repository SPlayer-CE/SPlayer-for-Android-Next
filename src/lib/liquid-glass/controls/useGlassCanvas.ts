import type { Ref } from "vue";
import type { GlassViewHandle, GlassViewSpec, GlassViewStats } from "./runtime";

/**
 * 将 canvas 注册到共享玻璃控件渲染器（懒加载 runtime）
 */
export function useGlassCanvas(
  canvasRef: Ref<HTMLCanvasElement | null>,
  getSpec: () => GlassViewSpec,
) {
  let handle: GlassViewHandle | null = null;

  onMounted(() => {
    const canvas = canvasRef.value;
    if (!canvas) return;
    let disposed = false;

    import("./runtime")
      .then(({ getGlassRuntime }) => getGlassRuntime())
      .then((runtime) => runtime.createView(canvas, getSpec))
      .then((view) => {
        if (disposed) view.dispose();
        else handle = view;
      })
      .catch((error) => console.warn("Liquid glass renderer unavailable", error));

    onBeforeUnmount(() => {
      disposed = true;
      handle?.dispose();
      handle = null;
    });
  });

  const invalidate = (): void => {
    handle?.invalidate();
  };

  const stats = (): GlassViewStats => handle?.stats() ?? { renders: 0, ms: 0 };

  return { invalidate, stats };
}
