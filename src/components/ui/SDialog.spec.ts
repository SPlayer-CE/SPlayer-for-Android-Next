import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount, type VueWrapper } from "@vue/test-utils";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
} from "reka-ui";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SDialog from "./SDialog.vue";

vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({ appearance: { advancedEffects: false } }),
}));
vi.mock("@/composables/useAndroidBack", () => ({
  useBackClosable: vi.fn(),
}));

const wrappers: VueWrapper[] = [];

const mountDialog = async (props: Record<string, unknown> = {}) => {
  const wrapper = mount(SDialog, {
    props: { open: true, ...props },
    attachTo: document.body,
    global: {
      components: {
        DialogRoot,
        DialogTrigger,
        DialogPortal,
        DialogOverlay,
        DialogContent,
        DialogTitle,
        DialogDescription,
        DialogClose,
      },
      stubs: {
        SButton: true,
        IconLucideX: true,
      },
    },
  });
  wrappers.push(wrapper);
  await nextTick();
  await nextTick();
  return wrapper;
};

const getDialogElement = (): HTMLElement => {
  const el = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
  expect(el).not.toBeNull();
  return el!;
};

describe("SDialog Android 居中定位", () => {
  beforeEach(() => {
    document.documentElement.dataset.platform = "android";
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }));
  });

  afterEach(() => {
    for (const wrapper of wrappers.splice(0)) wrapper.unmount();
    document.body.replaceChildren();
    delete document.documentElement.dataset.platform;
  });

  it("显式固定 height 弹窗保持 top-1/2 视口居中，不带 s-dialog-centered", async () => {
    await mountDialog({ height: "calc(100dvh - 40px)" });
    const dialog = getDialogElement();
    expect(dialog.classList.contains("top-1/2")).toBe(true);
    expect(dialog.classList.contains("-translate-y-1/2")).toBe(true);
    expect(dialog.classList.contains("s-dialog-centered")).toBe(false);
    expect(dialog.classList.contains("s-dialog-auto")).toBe(false);
  });

  it("height 默认 auto 时带 s-dialog-auto 且保持 top-1/2", async () => {
    await mountDialog();
    const dialog = getDialogElement();
    expect(dialog.classList.contains("s-dialog-auto")).toBe(true);
    expect(dialog.classList.contains("top-1/2")).toBe(true);
  });

  it("源码 CSS 中基于 --android-visual-height 计算 top 的规则仅匹配 .s-dialog-auto", () => {
    const source = readFileSync(resolve(__dirname, "SDialog.vue"), "utf-8");
    const style = source.slice(source.indexOf("<style>"));
    const rules = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
      selector: match[1].trim(),
      body: match[2],
    }));
    const topRules = rules.filter(
      (rule) => rule.body.includes("--android-visual-height") && /top\s*:/.test(rule.body),
    );
    expect(topRules.length).toBeGreaterThan(0);
    for (const rule of topRules) {
      expect(rule.selector).toContain(".s-dialog-auto");
      expect(rule.selector).not.toContain(".s-dialog-centered");
    }
    expect(style).not.toContain(".s-dialog-centered");
  });
});
