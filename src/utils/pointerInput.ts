/** 触屏/手写笔输入标记属性：存在时通过 CSS 禁用悬停样式，避免触屏点击后残留 hover */
export const TOUCH_INPUT_ATTR = "data-touch-input";

const FINE_HOVER_MEDIA_QUERY = "(hover: hover) and (pointer: fine)";
const POINTER_EVENTS = ["pointerdown", "pointermove", "pointerover"] as const;
const POINTER_LISTENER_OPTIONS: AddEventListenerOptions = {
  capture: true,
  passive: true,
};

const setTouchInputMode = (isTouch: boolean): void => {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (isTouch) {
    if (!root.hasAttribute(TOUCH_INPUT_ATTR)) root.setAttribute(TOUCH_INPUT_ATTR, "");
  } else if (root.hasAttribute(TOUCH_INPUT_ATTR)) {
    root.removeAttribute(TOUCH_INPUT_ATTR);
  }
};

/**
 * 按当前媒体能力初始化 `data-touch-input` 属性。
 * 不支持 `(hover: hover) and (pointer: fine)` 时标记为触屏模式；`matchMedia` 不可用时默认 `false`。
 */
export const syncInitialPointerInputMode = (): boolean => {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const mediaQuery =
    typeof window.matchMedia === "function" ? window.matchMedia(FINE_HOVER_MEDIA_QUERY) : undefined;
  const isTouch = mediaQuery ? !mediaQuery.matches : false;
  setTouchInputMode(isTouch);
  return isTouch;
};

/**
 * 初始化全局动态指针输入模式追踪：
 * - 触屏/手写笔（touch / pen）输入时设置 `data-touch-input`，阻止悬停态残留；
 * - 鼠标（mouse）输入时移除 `data-touch-input`，支持平板外接鼠标与触屏本混合输入；
 * - 忽略空字符串等未知 `pointerType`，避免合成事件误清状态。
 * @returns 移除全局监听并清除 `data-touch-input` 属性的清理函数
 */
export const initPointerInputMode = (): (() => void) => {
  syncInitialPointerInputMode();
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }

  const handlePointerEvent = (event: PointerEvent): void => {
    const { pointerType } = event;
    if (pointerType === "touch" || pointerType === "pen") {
      setTouchInputMode(true);
    } else if (pointerType === "mouse") {
      setTouchInputMode(false);
    }
  };

  for (const eventName of POINTER_EVENTS) {
    window.addEventListener(eventName, handlePointerEvent, POINTER_LISTENER_OPTIONS);
  }

  return () => {
    for (const eventName of POINTER_EVENTS) {
      window.removeEventListener(eventName, handlePointerEvent, { capture: true });
    }
    document.documentElement.removeAttribute(TOUCH_INPUT_ATTR);
  };
};
