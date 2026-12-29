import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { colord } from "colord";
import SColor from "./SColor.vue";

describe("SColor 拖动防回跳", () => {
  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = vi.fn();
    HTMLElement.prototype.releasePointerCapture = vi.fn();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          left: 0,
          top: 0,
          right: 100,
          bottom: 100,
          width: 100,
          height: 100,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("拖动期间忽略外部 modelValue 回写，松手时才提交一次 update:modelValue", async () => {
    const wrapper = mount(SColor, {
      props: { modelValue: "#ff0000" },
      global: {
        stubs: {
          SPopover: {
            template: '<div><slot name="trigger" /><div><slot /></div></div>',
          },
          SInput: {
            props: ["modelValue"],
            emits: ["update:modelValue"],
            template:
              '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
          },
        },
      },
    });

    const panel = wrapper.find(".aspect-square");
    await panel.trigger("pointerdown", {
      pointerId: 7,
      button: 0,
      buttons: 1,
      clientX: 80,
      clientY: 20,
    });
    await nextTick();

    // 拖动过程中只触发 change 预览，不 emit update:modelValue
    expect(wrapper.emitted("change")).toBeTruthy();
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    const input = wrapper.find("input");
    const colorWhileDragging = (input.element as HTMLInputElement).value;

    // 模拟慢速持久化期间外部 store 回写不同值，拖动中不应把色盘拉回该值
    await wrapper.setProps({ modelValue: "#00ff00" });
    await nextTick();
    expect((input.element as HTMLInputElement).value).toBe(colorWhileDragging);

    // 松手只提交一次最新预览色
    await panel.trigger("pointerup", { pointerId: 7, button: 0, clientX: 80, clientY: 20 });
    await nextTick();
    const updates = wrapper.emitted("update:modelValue");
    expect(updates).toHaveLength(1);
    expect(updates?.[0]?.[0]).toBe(colorWhileDragging);

    // 拖动结束后恢复对外部值的响应
    await wrapper.setProps({ modelValue: "#0000ff" });
    await nextTick();
    expect(colord((input.element as HTMLInputElement).value).toHex()).toBe("#0000ff");
  });
});
