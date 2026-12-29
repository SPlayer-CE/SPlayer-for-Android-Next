import { flushPromises, mount } from "@vue/test-utils";
import { h, type VNodeChild } from "vue";
import { createI18n } from "vue-i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformProfile } from "@shared/types/platform";
import PlatformAccount from "./PlatformAccount.vue";

const mocks = vi.hoisted(() => ({
  profile: null as PlatformProfile | null,
  getPlatformProfile: vi.fn(),
  setPlatformProfile: vi.fn(),
  clearPlatformProfile: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  invalidateSyncedApiContext: vi.fn(),
  apisCall: vi.fn(),
  adapter: {
    displayName: "KG",
    userIdLabel: "ID",
    fetchProfile: vi.fn(),
    logout: vi.fn(),
    setCookie: vi.fn(),
  },
}));

vi.mock("@/stores/data", () => ({
  useDataStore: () => ({
    getPlatformProfile: mocks.getPlatformProfile,
    setPlatformProfile: mocks.setPlatformProfile,
    clearPlatformProfile: mocks.clearPlatformProfile,
  }),
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({
    system: { system: { kugouLoginVersion: "standard" } },
    setSystem: vi.fn(),
  }),
}));
vi.mock("@/composables/useToast", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));
vi.mock("@/apis/login/platform", () => ({
  getPlatformAccountAdapter: () => mocks.adapter,
}));
vi.mock("@/core/player/MediaSessionManager", () => ({
  mediaSessionManager: { invalidateSyncedApiContext: mocks.invalidateSyncedApiContext },
}));
vi.mock("@/utils/config", () => ({ REPO_NAME: "SPlayer" }));

const profile: PlatformProfile = {
  userId: "1001",
  nickname: "Tester",
  avatarUrl: "",
  isVip: false,
};

const mountAccount = () =>
  mount(PlatformAccount, {
    props: { platform: "kugou" },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          missingWarn: false,
          fallbackWarn: false,
          locale: "zh",
          messages: {
            zh: {
              login: { failed: "login failed" },
              common: { cancel: "Cancel", confirm: "Confirm" },
              settings: {
                platformLogin: {
                  title: "登录 {name}",
                  desc: "登录后可获取对应平台播放地址",
                  loginWeb: "Web",
                  loginQr: "QR",
                  manualCookie: "Manual Cookie",
                  logout: "Logout",
                  logoutTitle: "logout",
                  logoutConfirm: "confirm {user}",
                  cookieTitle: "cookie",
                  cookiePlaceholder: "cookie",
                  toast: {
                    loginSuccess: "login ok {user}",
                    loginFailed: "login failed {name}",
                    logoutDone: "logout done {name}",
                    cookieSuccess: "cookie ok {name}",
                    cookieInvalid: "cookie invalid",
                  },
                },
              },
            },
          },
        }),
      ],
      stubs: {
        SButton: {
          props: ["disabled"],
          template: '<button :disabled="disabled"><slot name="icon" /><slot /></button>',
        },
        SDialog: {
          props: ["open"],
          template:
            '<div v-if="open"><slot /><slot name="footer" :close="() => $emit(\'update:open\', false)" /></div>',
        },
        SInput: {
          props: ["modelValue"],
          setup(
            props: { modelValue?: string },
            { emit }: { emit: (e: string, v: string) => void },
          ) {
            return (): VNodeChild =>
              h("textarea", {
                value: props.modelValue,
                onInput: (event: Event) =>
                  emit("update:modelValue", (event.target as HTMLTextAreaElement).value),
              });
          },
        },
        STag: { template: "<span><slot /></span>" },
        SLogo: true,
        SDropdownMenu: { template: '<div><slot name="trigger" /></div>' },
        QrLoginPanel: true,
        IconLucideMusic: true,
        IconLucideKey: true,
        IconLucideQrCode: true,
        IconLucideLogIn: true,
        IconLucideUnplug: true,
        IconLucideChevronDown: true,
        IconLucideX: true,
      },
    },
  });

const clickButton = async (wrapper: ReturnType<typeof mountAccount>, text: string) => {
  const button = wrapper.findAll("button").find((item) => item.text() === text);
  expect(button, `button ${text} should exist`).toBeDefined();
  await button!.trigger("click");
};

describe("PlatformAccount 登出与手动 Cookie 异常处理", () => {
  beforeEach(() => {
    mocks.profile = profile;
    mocks.getPlatformProfile.mockImplementation(() => mocks.profile);
    mocks.adapter.fetchProfile.mockResolvedValue(profile);
    mocks.adapter.logout.mockResolvedValue(undefined);
    mocks.adapter.setCookie.mockResolvedValue(true);
    mocks.apisCall.mockResolvedValue({ ok: true, data: { code: 200, loggedIn: true, profile } });
    (window as unknown as { api: unknown }).api = { apis: { call: mocks.apisCall } };
  });

  it("登出 logout reject 时不向外抛异常、不清本地资料并提示失败", async () => {
    const wrapper = mountAccount();
    await flushPromises();
    vi.clearAllMocks();
    mocks.adapter.logout.mockRejectedValueOnce(new Error("embedded API is not ready"));

    await clickButton(wrapper, "Logout");
    await clickButton(wrapper, "Confirm");
    await flushPromises();

    expect(mocks.adapter.logout).toHaveBeenCalledTimes(1);
    expect(mocks.clearPlatformProfile).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith("login failed");
    wrapper.unmount();
  });

  it("登出成功时正常清理本地资料并提示已退出", async () => {
    const wrapper = mountAccount();
    await flushPromises();
    vi.clearAllMocks();

    await clickButton(wrapper, "Logout");
    await clickButton(wrapper, "Confirm");
    await flushPromises();

    expect(mocks.clearPlatformProfile).toHaveBeenCalledWith("kugou");
    expect(mocks.toastSuccess).toHaveBeenCalledWith("logout done KG");
    expect(mocks.toastError).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("手动 Cookie 遇到网络/接口异常时不 logout、不清会话且保留弹窗输入", async () => {
    mocks.profile = null;
    const wrapper = mountAccount();
    await flushPromises();
    vi.clearAllMocks();
    mocks.apisCall.mockRejectedValueOnce(new Error("embedded API is not ready"));

    await clickButton(wrapper, "Manual Cookie");
    await wrapper.find("textarea").setValue("token=valid-cookie");
    await clickButton(wrapper, "Confirm");
    await flushPromises();

    expect(mocks.adapter.setCookie).toHaveBeenCalledWith("token=valid-cookie");
    expect(mocks.apisCall).toHaveBeenCalledWith("kugou", "user_detail", expect.any(Object));
    expect(mocks.adapter.logout).not.toHaveBeenCalled();
    expect(mocks.clearPlatformProfile).not.toHaveBeenCalled();
    expect(mocks.setPlatformProfile).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith("login failed KG");
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect((wrapper.find("textarea").element as HTMLTextAreaElement).value).toBe(
      "token=valid-cookie",
    );
    wrapper.unmount();
  });

  it("手动 Cookie 收到 res.ok=false 错误响应时同样不误删已保存 Cookie", async () => {
    mocks.profile = null;
    const wrapper = mountAccount();
    await flushPromises();
    vi.clearAllMocks();
    mocks.apisCall.mockResolvedValueOnce({ ok: false, error: "KG HTTP 500" });

    await clickButton(wrapper, "Manual Cookie");
    await wrapper.find("textarea").setValue("token=valid-cookie");
    await clickButton(wrapper, "Confirm");
    await flushPromises();

    expect(mocks.adapter.logout).not.toHaveBeenCalled();
    expect(mocks.clearPlatformProfile).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith("login failed KG");
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("手动 Cookie 被明确判定未登录时才清除会话并提示 Cookie 无效", async () => {
    mocks.profile = null;
    const wrapper = mountAccount();
    await flushPromises();
    vi.clearAllMocks();
    mocks.apisCall.mockResolvedValueOnce({ ok: true, data: { code: 200, loggedIn: false } });

    await clickButton(wrapper, "Manual Cookie");
    await wrapper.find("textarea").setValue("token=expired-cookie");
    await clickButton(wrapper, "Confirm");
    await flushPromises();

    expect(mocks.adapter.logout).toHaveBeenCalledTimes(1);
    expect(mocks.clearPlatformProfile).toHaveBeenCalledWith("kugou");
    expect(mocks.toastError).toHaveBeenCalledWith("cookie invalid");
    wrapper.unmount();
  });

  it("手动 Cookie 校验成功时写入资料并关闭弹窗", async () => {
    mocks.profile = null;
    const wrapper = mountAccount();
    await flushPromises();
    vi.clearAllMocks();
    mocks.apisCall.mockResolvedValueOnce({
      ok: true,
      data: { code: 200, loggedIn: true, profile },
    });

    await clickButton(wrapper, "Manual Cookie");
    await wrapper.find("textarea").setValue("token=new-cookie");
    await clickButton(wrapper, "Confirm");
    await flushPromises();

    expect(mocks.setPlatformProfile).toHaveBeenCalledWith("kugou", profile);
    expect(mocks.adapter.logout).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith("cookie ok KG");
    expect(wrapper.find("textarea").exists()).toBe(false);
    wrapper.unmount();
  });
});
