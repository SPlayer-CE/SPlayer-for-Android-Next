import { beforeEach, describe, expect, it, vi } from "vitest";
import songUrl from "./song_url";

const { nodeHttpRequest } = vi.hoisted(() => ({ nodeHttpRequest: vi.fn() }));

vi.mock("../../http", () => ({ nodeHttpRequest, randomUuidV4: () => "guid-1" }));
vi.mock("../core/request", () => ({
  getQQMusicCookies: () => ({}),
  getQQMusicUin: () => "0",
  refreshQMCredential: vi.fn().mockResolvedValue(false),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("QQ 音乐 song_url 错误区分", () => {
  it("网络超时或 HTTP 502 时抛出异常，不再误报 403 无版权/需 VIP", async () => {
    nodeHttpRequest.mockRejectedValueOnce(new Error("ETIMEDOUT"));
    await expect(songUrl({ id: "001ABC" })).rejects.toThrow(/ETIMEDOUT/);

    nodeHttpRequest.mockResolvedValueOnce({
      status: 502,
      json: () => ({}),
    });
    await expect(songUrl({ id: "001ABC" })).rejects.toThrow(/QM HTTP 502/);
  });

  it("仅当接口成功响应且确实无可用 purl 时才返回 403", async () => {
    nodeHttpRequest.mockResolvedValueOnce({
      status: 200,
      json: () => ({
        code: 0,
        req_0: { code: 0, data: { midurlinfo: [{ filename: "M500001ABC.mp3", purl: "" }] } },
      }),
    });
    const res = (await songUrl({ id: "001ABC" })) as { code: number };
    expect(res.code).toBe(403);
  });
});
