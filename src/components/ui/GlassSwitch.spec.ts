import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import GlassSwitch from "./GlassSwitch.vue";

interface PointerInit {
  clientX: number;
  pointerId?: number;
  button?: number;
}

/** happy-dom 缺少 PointerEvent 构造与指针捕获实现，手动派发并补齐字段 */
const firePointer = (el: HTMLElement, type: string, init: PointerInit): void => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    clientX: init.clientX,
    pointerId: init.pointerId ?? 1,
    button: init.button ?? 0,
  });
  el.dispatchEvent(event);
};

const mountSwitch = (modelValue: boolean) => {
  const wrapper = mount(GlassSwitch, { props: { modelValue } });
  const button = wrapper.find("button").element as HTMLButtonElement;
  button.setPointerCapture = (): void => {};
  return { wrapper, button };
};

describe("GlassSwitch 轻点判定", () => {
  it("触摸轻点带有抖动时仍按单击切换", () => {
    const { wrapper, button } = mountSwitch(true);
    firePointer(button, "pointerdown", { clientX: 100 });
    firePointer(button, "pointermove", { clientX: 106 });
    firePointer(button, "pointerup", { clientX: 106 });
    expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual([false]);
  });

  it("滑动超过阈值后按拖动位置判定", () => {
    const { wrapper, button } = mountSwitch(true);
    firePointer(button, "pointerdown", { clientX: 100 });
    firePointer(button, "pointermove", { clientX: 80 });
    firePointer(button, "pointerup", { clientX: 80 });
    expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual([false]);
  });
});
