import { describe, expect, it } from "vitest";
import { isNewerVersion } from "@/utils/version";

describe("isNewerVersion", () => {
  it("识别补丁版本升级", () => {
    expect(isNewerVersion("1.1.3", "1.1.2")).toBe(true);
    expect(isNewerVersion("v1.1.3", "1.1.2")).toBe(true);
  });

  it("相同版本（含 v 前缀）判定为不新", () => {
    expect(isNewerVersion("v1.1.2", "1.1.2")).toBe(false);
    expect(isNewerVersion("1.1.2", "1.1.2")).toBe(false);
  });

  it("逐段比较而非字符串比较", () => {
    expect(isNewerVersion("1.1.10", "1.1.9")).toBe(true);
    expect(isNewerVersion("1.2.0", "1.1.99")).toBe(true);
    expect(isNewerVersion("1.1.9", "1.1.10")).toBe(false);
  });

  it("段数不同时缺失段按 0 处理", () => {
    expect(isNewerVersion("1.2", "1.1.9")).toBe(true);
    expect(isNewerVersion("1.1.2.0", "1.1.2")).toBe(false);
  });
});
