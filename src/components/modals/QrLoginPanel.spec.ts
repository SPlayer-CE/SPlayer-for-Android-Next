import { flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QrLoginAdapter } from "@/apis/login/platform";
import type { PlatformProfile } from "@shared/types/platform";
import QrLoginPanel from "./QrLoginPanel.vue";

const mountPanel = (adapter: QrLoginAdapter) =>
  mount(QrLoginPanel, {
    props: { active: true, adapter },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          missingWarn: false,
          fallbackWarn: false,
          messages: {
            zh: {
              login: {
                qrTipExpired: "TIP_EXPIRED",
                qrTipScanned: "TIP_SCANNED",
                qrTipDone: "TIP_DONE",
                qrTipWaiting: "TIP_WAITING",
                qrLoadFailed: "LOAD_FAILED",
              },
              common: { retry: "RETRY" },
            },
          },
          locale: "zh",
        }),
      ],
      stubs: {
        SButton: { template: "<button><slot /></button>" },
        SLoading: true,
      },
    },
  });

describe("QrLoginPanel 轮询与提交", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("在 check 挂起时外部暂停不会被轮询复活，外部恢复后重新轮询", async () => {
    let resolveCheck!: (value: { state: "waiting" }) => void;
    const pendingCheck = new Promise<{ state: "waiting" }>((resolve) => {
      resolveCheck = resolve;
    });
    const adapter: QrLoginAdapter = {
      create: vi.fn().mockResolvedValue({ key: "qr-1", content: "data:image/png;base64,AAAA" }),
      check: vi.fn().mockReturnValueOnce(pendingCheck).mockResolvedValue({ state: "waiting" }),
    };
    const wrapper = mountPanel(adapter);
    await flushPromises();

    await vi.advanceTimersByTimeAsync(1500);
    expect(adapter.check).toHaveBeenCalledTimes(1);

    const vm = wrapper.vm as unknown as { pause: () => void; resume: () => void };
    vm.pause();
    resolveCheck({ state: "waiting" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(adapter.check).toHaveBeenCalledTimes(1);

    vm.resume();
    await vi.advanceTimersByTimeAsync(1500);
    expect(adapter.check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1500);
    expect(adapter.check).toHaveBeenCalledTimes(3);
    wrapper.unmount();
  });

  it("commit 失败时恢复到等待状态继续重试，成功后才发出 success", async () => {
    const profile: PlatformProfile = {
      userId: "42",
      nickname: "KG User",
      avatarUrl: "",
      isVip: false,
    };
    const adapter: QrLoginAdapter = {
      create: vi.fn().mockResolvedValue({ key: "kg-1", content: "data:image/png;base64,AAAA" }),
      check: vi.fn().mockResolvedValue({ state: "success" }),
      commit: vi
        .fn()
        .mockRejectedValueOnce(new Error("embedded API not ready"))
        .mockResolvedValueOnce(profile),
    };
    const wrapper = mountPanel(adapter);
    await flushPromises();

    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();

    expect(adapter.commit).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted("success")).toBeUndefined();
    expect(wrapper.text()).toContain("TIP_WAITING");
    expect(wrapper.text()).not.toContain("TIP_DONE");

    await vi.advanceTimersByTimeAsync(1500);
    await flushPromises();

    expect(adapter.check).toHaveBeenCalledTimes(2);
    expect(adapter.commit).toHaveBeenCalledTimes(2);
    expect(wrapper.emitted("success")).toEqual([[profile]]);
    expect(wrapper.text()).toContain("TIP_DONE");

    await vi.advanceTimersByTimeAsync(10_000);
    expect(adapter.check).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });
});
