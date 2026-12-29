import { mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import SButton from "./SButton.vue";

vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({ appearance: { advancedEffects: false } }),
}));
vi.mock("@/directives/ripple", () => ({ vRipple: {} }));

it.each(["filled", "outline", "bordered", "secondary", "tertiary", "ghost", "text"] as const)(
  "variant=%s 的 hover 高亮通过动态 can-hover:hover: 门控，触屏点击不残留高亮",
  (variant) => {
    const wrapper = mount(SButton, {
      props: { variant, type: "cover" },
      slots: { default: "OK" },
      global: { stubs: { SLoading: true } },
    });
    const classStr = wrapper.get("button").classes().join(" ");
    expect(classStr).toContain("not-disabled:can-hover:hover:");
    expect(classStr).not.toMatch(/(^|\s)not-disabled:hover:/);
    expect(classStr).not.toMatch(/(^|\s)hover:/);
    expect(classStr).not.toContain("[@media(hover:hover)_and_(pointer:fine)]:hover:");
  },
);

it("所有 49 处预设 hover 类均使用 can-hover:hover: 且无任何裸 hover:", () => {
  const source = readFileSync(resolve(__dirname, "SButton.vue"), "utf-8");
  const canHoverMatches = source.match(/not-disabled:can-hover:hover:/g) ?? [];
  const withoutCanHover = source.replaceAll("can-hover:hover:", "");

  expect(canHoverMatches).toHaveLength(49);
  expect(withoutCanHover).not.toMatch(/hover:/);
  expect(source).not.toContain("[@media(hover:hover)_and_(pointer:fine)]:hover:");
});
