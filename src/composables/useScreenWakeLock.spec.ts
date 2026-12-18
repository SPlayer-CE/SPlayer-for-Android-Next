import { mount } from "@vue/test-utils";
import { defineComponent, ref, type Ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useScreenWakeLock } from "./useScreenWakeLock";

interface FakeWakeLockSentinel {
  release: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
}

const createSentinel = (): FakeWakeLockSentinel => ({
  release: vi.fn(() => Promise.resolve()),
  addEventListener: vi.fn(),
});

const mountWakeLock = (active: Ref<boolean>) =>
  mount(
    defineComponent({
      setup() {
        useScreenWakeLock(active);
        return () => null;
      },
    }),
  );

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe("useScreenWakeLock", () => {
  beforeEach(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("releases a lock that resolves after unmount", async () => {
    const sentinel = createSentinel();
    let resolveRequest!: (value: WakeLockSentinel) => void;
    const request = vi.fn(
      () =>
        new Promise<WakeLockSentinel>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    Object.defineProperty(navigator, "wakeLock", {
      value: { request },
      configurable: true,
    });

    const wrapper = mountWakeLock(ref(true));
    expect(request).toHaveBeenCalledWith("screen");

    wrapper.unmount();
    resolveRequest(sentinel as unknown as WakeLockSentinel);
    await flushMicrotasks();

    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it("releases superseded pending requests when active toggles back", async () => {
    const first = createSentinel();
    const second = createSentinel();
    const resolvers: Array<(value: WakeLockSentinel) => void> = [];
    const request = vi.fn(
      () =>
        new Promise<WakeLockSentinel>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    Object.defineProperty(navigator, "wakeLock", {
      value: { request },
      configurable: true,
    });

    const active = ref(true);
    const wrapper = mountWakeLock(active);
    active.value = false;
    await flushMicrotasks();
    active.value = true;
    await flushMicrotasks();
    expect(request).toHaveBeenCalledTimes(2);

    resolvers[0]?.(first as unknown as WakeLockSentinel);
    resolvers[1]?.(second as unknown as WakeLockSentinel);
    await flushMicrotasks();

    expect(first.release).toHaveBeenCalledTimes(1);
    expect(second.release).not.toHaveBeenCalled();

    wrapper.unmount();
    expect(second.release).toHaveBeenCalledTimes(1);
  });
});
