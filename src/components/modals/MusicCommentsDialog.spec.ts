import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { expect, it, vi } from "vitest";
import type { CommentSource, MusicCommentPage } from "@shared/types/comment";
import MusicCommentsDialog from "./MusicCommentsDialog.vue";

const { holder, sources, get } = vi.hoisted(() => {
  const page: MusicCommentPage = { list: [], total: 1234567, page: 1, limit: 20 };
  return {
    holder: {
      isAndroid: true,
      status: null as { commentsOpen: boolean } | null,
      layout: {
        isPhoneLandscape: { value: true },
        isAndroidTablet: { value: false },
        isLandscape: { value: true },
      },
    },
    sources: vi.fn(async (): Promise<CommentSource[]> => [
      {
        id: "qqmusic",
        name: "QM",
        kind: "builtin",
        platform: "qqmusic",
        tabs: ["hot", "new"],
      } as CommentSource,
    ]),
    get: vi.fn(async () => ({ ok: true as const, data: page })),
  };
});
vi.mock("@/services/bridge", () => ({
  get isAndroid() {
    return holder.isAndroid;
  },
}));
vi.mock("@/stores/status", async () => {
  const { reactive } = await import("vue");
  holder.status = reactive({
    commentsOpen: false,
    commentsTrack: { id: "1", source: "qqmusic", title: "Song" },
  }) as never;
  return { useStatusStore: () => holder.status };
});
vi.mock("@/composables/useResponsiveLayout", () => ({
  useResponsiveLayout: () => holder.layout,
}));
vi.mock("@/composables/useToast", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/utils/time", () => ({ formatDate: () => "" }));
window.api = { comments: { sources, get } } as unknown as typeof window.api;

declare module "vitest" {
  // no-op
}

const mountDialog = () => {
  const wrapper = mount(MusicCommentsDialog, {
    global: {
      plugins: [
        createI18n({
          legacy: false,
          missingWarn: false,
          messages: {
            en: {
              common: { refresh: "Refresh" },
              comments: { hot: "Hot", new: "Latest", title: "Comments" },
            },
          },
        }),
      ],
      stubs: {
        SDialog: {
          name: "SDialog",
          props: ["open", "maxWidth", "width", "height", "contentClass", "preventOpenAutoFocus"],
          template: "<div><slot /></div>",
        },
        STabs: {
          name: "STabs",
          props: ["tabs"],
          template: '<div><span v-for="tab in tabs" :key="tab.key">{{tab.label}}</span></div>',
        },
        SSelect: { name: "SSelect", template: "<div />" },
        SButton: true,
        SLoading: true,
        SImg: true,
        SCard: true,
        IconLucideRefreshCw: true,
        IconLucideMessageCircleOff: true,
      },
    },
  });
  holder.status!.commentsOpen = true;
  return wrapper;
};

it("手机竖屏纳入可视区高度与安全区、保持 84% 比例与显式安全区 max-width，并阻止 Android 自动聚焦", async () => {
  holder.isAndroid = true;
  holder.layout.isPhoneLandscape.value = false;
  holder.layout.isAndroidTablet.value = false;
  holder.layout.isLandscape.value = false;
  const wrapper = mountDialog();
  await vi.waitFor(() => expect(wrapper.text()).toContain("Latest (1234567)"));
  const dialog = wrapper.getComponent({ name: "SDialog" });

  expect(dialog.props("height")).toContain("--android-visual-height");
  expect(dialog.props("height")).toContain("0.84");
  expect(dialog.props("height")).toContain("--safe-area-top");
  expect(dialog.props("height")).toContain("--safe-area-bottom");
  expect(dialog.props("maxWidth")).not.toBe("none");
  expect(dialog.props("maxWidth")).toContain("--android-visual-width");
  expect(dialog.props("maxWidth")).toContain("--safe-area-left");
  expect(dialog.props("maxWidth")).toContain("--safe-area-right");
  expect(dialog.props("preventOpenAutoFocus")).toBe(true);
  expect(
    wrapper.get(".comments-tabs").element.parentElement?.classList.contains("comments-toolbar"),
  ).toBe(true);
});

it("手机横屏用足安全区宽高缓解拥挤，平板保留宽敞居中大弹窗并计入安全区", () => {
  holder.isAndroid = true;
  holder.layout.isPhoneLandscape.value = true;
  holder.layout.isAndroidTablet.value = false;
  holder.layout.isLandscape.value = true;
  const phoneLandscape = mountDialog();
  let dialog = phoneLandscape.getComponent({ name: "SDialog" });
  expect(dialog.props("width")).toContain("--android-visual-width");
  expect(dialog.props("width")).toContain("--safe-area-left");
  expect(dialog.props("maxWidth")).toContain("--android-visual-width");
  expect(dialog.props("height")).toContain("--android-visual-height");
  expect(dialog.props("height")).toContain("--safe-area-top");
  expect(dialog.props("height")).toContain("--safe-area-bottom");
  expect(dialog.props("preventOpenAutoFocus")).toBe(true);

  holder.layout.isPhoneLandscape.value = false;
  holder.layout.isAndroidTablet.value = true;
  holder.layout.isLandscape.value = true;
  const tablet = mountDialog();
  dialog = tablet.getComponent({ name: "SDialog" });
  expect(dialog.props("height")).toContain("min(720px");
  expect(dialog.props("height")).toContain("--android-visual-height");
  expect(dialog.props("height")).toContain("--safe-area-top");
  expect(dialog.props("height")).toContain("--safe-area-bottom");
  expect(dialog.props("width")).toContain("860px");
  expect(dialog.props("maxWidth")).not.toBe("none");
  expect(dialog.props("preventOpenAutoFocus")).toBe(true);
});

it("桌面端允许弹窗自动聚焦，且样式中横屏紧凑规则仅作用于手机并避免压盖与长标题溢出", () => {
  holder.isAndroid = false;
  holder.layout.isPhoneLandscape.value = false;
  holder.layout.isAndroidTablet.value = false;
  holder.layout.isLandscape.value = true;
  const desktop = mountDialog();
  const dialog = desktop.getComponent({ name: "SDialog" });
  expect(dialog.props("preventOpenAutoFocus")).toBe(false);
  expect(dialog.props("maxWidth")).not.toBe("none");

  const source = readFileSync(resolve(__dirname, "MusicCommentsDialog.vue"), "utf-8");
  expect(source).toContain("-webkit-line-clamp: 2");
  expect(source).toContain("line-clamp: 2");

  const landscapeBlock = source.slice(source.indexOf("@media (orientation: landscape)"));
  expect(landscapeBlock).toContain(
    ':root[data-device="phone"] [role="dialog"].music-comments-dialog .s-dialog-header',
  );
  expect(landscapeBlock).toContain("min-height: 44px");
  expect(landscapeBlock).toContain(
    ':root[data-device="phone"] [role="dialog"].music-comments-dialog > .s-button',
  );
  expect(landscapeBlock).toContain("top: 6px");
  expect(landscapeBlock).not.toMatch(/^\s*\[role="dialog"\]\.music-comments-dialog/m);
});
