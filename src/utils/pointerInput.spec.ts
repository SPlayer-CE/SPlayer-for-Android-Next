import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  initPointerInputMode,
  syncInitialPointerInputMode,
  TOUCH_INPUT_ATTR,
} from "./pointerInput";

const mockMatchMedia = (matches: boolean) => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
};

const dispatchPointer = (
  target: EventTarget,
  type: "pointerdown" | "pointermove" | "pointerover",
  pointerType: string,
  bubbles = true,
) => {
  const event = new Event(type, { bubbles });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  target.dispatchEvent(event);
};

describe("pointerInput 动态指针输入模式", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    document.documentElement.removeAttribute(TOUCH_INPUT_ATTR);
  });

  afterEach(() => {
    document.documentElement.removeAttribute(TOUCH_INPUT_ATTR);
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  });

  it("syncInitialPointerInputMode 按媒体查询初始化并在 matchMedia 不可用时默认 false", () => {
    mockMatchMedia(false);
    expect(syncInitialPointerInputMode()).toBe(true);
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(true);

    mockMatchMedia(true);
    expect(syncInitialPointerInputMode()).toBe(false);
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(false);

    document.documentElement.setAttribute(TOUCH_INPUT_ATTR, "");
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    expect(syncInitialPointerInputMode()).toBe(false);
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(false);
  });

  it("支持触屏、手写笔与外接鼠标动态切换，并忽略空字符串等未知 pointerType", () => {
    mockMatchMedia(false);
    const cleanup = initPointerInputMode();
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(true);

    // 平板外接鼠标移动后应立即恢复 hover
    dispatchPointer(window, "pointermove", "mouse");
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(false);

    // 触屏本手指点击后切换为触屏模式，避免 hover 残留
    dispatchPointer(window, "pointerdown", "touch");
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(true);

    // 未知/空 pointerType 不可误清当前状态
    dispatchPointer(window, "pointerover", "");
    dispatchPointer(window, "pointermove", "unknown");
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(true);

    // 鼠标悬停后恢复鼠标模式
    dispatchPointer(window, "pointerover", "mouse");
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(false);

    // 空 pointerType 在鼠标模式下同样保持原状
    dispatchPointer(window, "pointerdown", "");
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(false);

    // 手写笔输入同样禁用 hover 残留
    dispatchPointer(window, "pointerdown", "pen");
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(true);

    cleanup();
  });

  it("使用 capture 阶段监听并在调用清理函数后移除全部监听", () => {
    mockMatchMedia(true);
    const cleanup = initPointerInputMode();
    const child = document.createElement("button");
    document.body.appendChild(child);

    // 非冒泡事件在 capture 阶段仍应被 window 捕获
    dispatchPointer(child, "pointerdown", "touch", false);
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(true);

    cleanup();

    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(false);
    dispatchPointer(window, "pointerdown", "touch");
    dispatchPointer(window, "pointermove", "mouse");
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(false);

    child.remove();
  });

  it("触屏 pointerdown 设置标记后，cleanup 移除属性且后续事件不再设回", () => {
    mockMatchMedia(true);
    const cleanup = initPointerInputMode();

    dispatchPointer(window, "pointerdown", "touch");
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(true);

    cleanup();
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(false);

    dispatchPointer(window, "pointerdown", "touch");
    dispatchPointer(window, "pointermove", "pen");
    dispatchPointer(window, "pointerover", "touch");
    expect(document.documentElement.hasAttribute(TOUCH_INPUT_ATTR)).toBe(false);
  });
});
