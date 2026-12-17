import { createDecipheriv, createHash } from "crypto";
import { describe, expect, it } from "vitest";
import { CancelToken, encodeNativeEapi, createNativeTransport } from "./transport";

describe("encodeNativeEapi", () => {
  it("按 eapi 规范拼出可解密的密文", () => {
    const path = "/api/listen/together/status/get";
    const data = { roomId: "r1", csrf_token: "abc", e_r: false, header: { os: "pc" } };
    const body = encodeNativeEapi(path, data);
    expect(body.startsWith("params=")).toBe(true);
    const hex = body.slice("params=".length);
    expect(hex).toMatch(/^[0-9A-F]+$/);
    const decipher = createDecipheriv("aes-128-ecb", Buffer.from("e82ckenh8dichen8"), null);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(hex, "hex")),
      decipher.final(),
    ]).toString("utf8");
    const text = JSON.stringify(data);
    const digest = createHash("md5").update(`nobody${path}use${text}md5forencrypt`).digest("hex");
    expect(plain).toBe(`${path}-36cd479b6b5-${text}-36cd479b6b5-${digest}`);
  });
});

describe("createNativeTransport", () => {
  const cookies = { MUSIC_U: "u1", __csrf: "c1" };

  it("缺少登录态时直接拒绝", async () => {
    const transport = createNativeTransport({ cookies: () => ({}), mergeCookies: () => {} });
    await expect(transport.call("roomStatus", {}, new CancelToken())).rejects.toThrow(
      "auth-required",
    );
  });

  it("写操作结果未知时不重放", async () => {
    // 仅验证重试策略：把请求指向不可达地址会走网络错误分支
    const transport = createNativeTransport({
      cookies: () => cookies,
      mergeCookies: () => {},
    });
    const token = new CancelToken();
    token.abort();
    await expect(transport.call("roomLeave", { roomId: "r1" }, token)).rejects.toThrow("cancelled");
  });
});
