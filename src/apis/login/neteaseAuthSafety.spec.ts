import { beforeEach, describe, expect, it, vi } from "vitest";
import { NeteaseApiError } from "@/apis/netease";
import { isExplicitNeteaseAuthFailure } from "@/apis/neteaseAuth";
import { fetchLoginStatus } from "./netease";

const loginStatusMock = vi.hoisted(() => vi.fn());

vi.mock("@/apis/netease", async () => {
  const actual = await vi.importActual<typeof import("@/apis/netease")>("@/apis/netease");
  return {
    ...actual,
    netease: {
      login_status: loginStatusMock,
    },
  };
});

vi.mock("@/services/bridge", () => ({
  isAndroid: true,
  neteaseRestCall: vi.fn(),
}));

describe("fetchLoginStatus 防弱网/网关非 200 误清登录态", () => {
  beforeEach(() => {
    loginStatusMock.mockReset();
  });

  it("HTTP 200 包裹的 502/-460/HTML/空对象抛非鉴权 NeteaseApiError，不返回 null", async () => {
    for (const payload of [
      { code: 502, msg: "Bad Gateway" },
      { data: { code: -460 } },
      "<html>502 Bad Gateway</html>",
      {},
      { data: { code: 200 } },
      { code: 200, data: { code: 502, account: null } },
      { code: 200, account: { id: 42 }, profile: {} },
      { code: 502, msg: "login required by upstream gateway" },
    ]) {
      loginStatusMock.mockResolvedValueOnce(payload);
      let caught: unknown;
      try {
        await fetchLoginStatus();
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(NeteaseApiError);
      const err = caught as NeteaseApiError;
      expect(
        isExplicitNeteaseAuthFailure({
          status: err.status,
          body: err.body,
          message: err.message,
        }),
      ).toBe(false);
    }
  });

  it("明确 301 登录失效抛出可被 isExplicitNeteaseAuthFailure 识别的 NeteaseApiError", async () => {
    loginStatusMock.mockResolvedValueOnce({ code: 301, msg: "需要登录" });
    let caught: unknown;
    try {
      await fetchLoginStatus();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NeteaseApiError);
    const err = caught as NeteaseApiError;
    expect(
      isExplicitNeteaseAuthFailure({
        status: err.status,
        body: err.body,
        message: err.message,
      }),
    ).toBe(true);
  });

  it("code=200 游客/无账号返回 null，有效账号正常返回 profile", async () => {
    loginStatusMock.mockResolvedValueOnce({
      data: { code: 200, account: { id: 1, anonimous: true }, profile: null },
    });
    expect(await fetchLoginStatus()).toBeNull();

    loginStatusMock.mockResolvedValueOnce({
      data: {
        code: 200,
        account: { id: 42 },
        profile: { userId: 42, nickname: "Tester", avatarUrl: "https://a" },
      },
    });
    const profile = await fetchLoginStatus();
    expect(profile).toMatchObject({ userId: 42, nickname: "Tester" });
  });
});

it("明确空账号判游客，传输异常原样上传", async () => {
  loginStatusMock.mockResolvedValueOnce({ code: 200, data: { account: null, profile: null } });
  expect(await fetchLoginStatus()).toBeNull();
  for (const code of [301, 502]) {
    const error = new NeteaseApiError("upstream login required", code);
    loginStatusMock.mockRejectedValueOnce(error);
    await expect(fetchLoginStatus()).rejects.toBe(error);
    expect(isExplicitNeteaseAuthFailure(error)).toBe(code === 301);
  }
});
