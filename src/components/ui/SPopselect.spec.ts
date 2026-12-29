import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import SPopselect from "./SPopselect.vue";

vi.mock("@/composables/useAndroidBack", () => ({
  useBackClosable: vi.fn(),
}));

vi.mock("@/composables/useZIndex", async () => {
  const { ref } = await import("vue");
  return {
    usePopupZIndex: () => ({
      zIndex: ref(1000),
      onOpenChange: vi.fn(),
    }),
  };
});

const SelectRootStub = {
  name: "SelectRoot",
  props: ["open", "modelValue", "disabled"],
  emits: ["update:open", "update:modelValue"],
  template: "<div><slot /></div>",
};

const mountPopselect = (props: { modelValue?: string | number | boolean | null } = {}) =>
  mount(SPopselect, {
    props: props as unknown as { modelValue?: string | number | boolean },
    global: {
      stubs: {
        SelectRoot: SelectRootStub,
        SelectTrigger: true,
        SelectPortal: true,
        SelectContent: true,
        SelectViewport: true,
        SelectItem: true,
        SelectItemText: true,
        SelectItemIndicator: true,
        IconLucideCheck: true,
      },
    },
  });

describe("SPopselect", () => {
  it("modelValue 为 undefined 时传给 SelectRoot 的 model-value 为空字符串", () => {
    const wrapper = mountPopselect({ modelValue: undefined });
    const selectRoot = wrapper.getComponent({ name: "SelectRoot" });
    expect(selectRoot.props("modelValue")).toBe("");
    expect(selectRoot.props("modelValue")).not.toBe("undefined");
  });

  it("modelValue 为 null 时传给 SelectRoot 的 model-value 为空字符串", () => {
    const wrapper = mountPopselect({ modelValue: null });
    const selectRoot = wrapper.getComponent({ name: "SelectRoot" });
    expect(selectRoot.props("modelValue")).toBe("");
    expect(selectRoot.props("modelValue")).not.toBe("undefined");
  });

  it("正常 modelValue 转为字符串传给 SelectRoot", () => {
    const textWrapper = mountPopselect({ modelValue: "hi-res" });
    expect(textWrapper.getComponent({ name: "SelectRoot" }).props("modelValue")).toBe("hi-res");

    const numberWrapper = mountPopselect({ modelValue: 0 });
    expect(numberWrapper.getComponent({ name: "SelectRoot" }).props("modelValue")).toBe("0");
  });

  it("弹层打开状态下组件卸载会补发 update:open(false)", async () => {
    const wrapper = mountPopselect({ modelValue: "hq" });
    const selectRoot = wrapper.getComponent({ name: "SelectRoot" });

    selectRoot.vm.$emit("update:open", true);
    await wrapper.vm.$nextTick();
    expect(selectRoot.props("open")).toBe(true);
    expect(wrapper.emitted("update:open")).toEqual([[true]]);

    wrapper.unmount();
    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
  });

  it("弹层未打开时组件卸载不会发出 update:open", () => {
    const wrapper = mountPopselect({ modelValue: "hq" });
    wrapper.unmount();
    expect(wrapper.emitted("update:open")).toBeUndefined();
  });
});
