import { createApp, h } from "vue";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { useDragOpenPlayer } from "./useDragOpenPlayer";

vi.mock("@/services/bridge", () => ({ isAndroid: true }));
vi.mock("@/stores/status", () => ({ useStatusStore: () => ({ isPlayerExpanded: false }) }));
vi.mock("./useResponsiveLayout", () => ({
  useResponsiveLayout: () => ({ isPhoneLayout: { value: true } }),
}));

const mountBar = () => {
  let bar!: ReturnType<typeof useDragOpenPlayer>;
  const app = createApp({
    setup() {
      bar = useDragOpenPlayer(false);
      return () => h("div");
    },
  });
  app.mount(document.createElement("div"));
  onTestFinished(() => app.unmount());
  return bar;
};

const pointer = (type: string, clientX = 0, clientY = 0) =>
  new PointerEvent(type, { pointerType: "touch", pointerId: 1, clientX, clientY });
const click = (detail = 1) => new MouseEvent("click", { detail, cancelable: true });

describe("横屏迷你播放栏", () => {
  it.each(["pointerup", "pointercancel"])("纵向拖动 %s 后不吞掉下一次点按", (type) => {
    const { bindPointer: p } = mountBar();
    p.onDown(pointer("pointerdown"));
    p.onMove(pointer("pointermove", 0, 20));
    p.onEnd(pointer(type));
    p.onDown(pointer("pointerdown"));
    p.onEnd(pointer("pointerup"));
    const tap = click();
    p.onClick(tap);
    expect(tap.defaultPrevented).toBe(false);
  });

  it("只拦截拖动合成的点击，允许键盘激活", () => {
    const { bindPointer: p } = mountBar();
    p.onDown(pointer("pointerdown"));
    p.onMove(pointer("pointermove", 0, -20));
    p.onEnd(pointer("pointerup"));
    const keyboard = click(0);
    p.onClick(keyboard);
    expect(keyboard.defaultPrevented).toBe(false);
    const synthetic = click();
    p.onClick(synthetic);
    expect(synthetic.defaultPrevented).toBe(true);
  });

  it.each(["pointercancel", "pointerup"])("横向滑动仅在松手时切歌 %s", (type) => {
    const bar = mountBar();
    const p = bar.bindPointer;
    p.onDown(pointer("pointerdown"));
    p.onMove(pointer("pointermove", -12));
    p.onMove(pointer("pointermove", -70));
    p.onEnd(pointer(type));
    expect(bar.horizontalSwipeDirection.value).toBe(type === "pointerup" ? "left" : null);
  });
});
