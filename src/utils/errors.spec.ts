import { describe, expect, it } from "vitest";
import { NeteaseApiError } from "@/apis/netease";
import { getErrorMessage } from "./errors";

describe("getErrorMessage", () => {
  it.each([
    [" 网络异常 ", "网络异常"],
    [new Error("连接超时"), "连接超时"],
    [{ message: "需要登录" }, "需要登录"],
    [{ message: {}, msg: "请重试" }, "请重试"],
    [new NeteaseApiError("[object Object]", 500, { msg: "服务繁忙" }), "服务繁忙"],
    [new NeteaseApiError("[object Object]", 500, "网关超时"), "网关超时"],
    [{ error: { message: "评论接口受限" } }, "评论接口受限"],
  ] as const)("保留可读消息 %#", (error, expected) => {
    expect(getErrorMessage(error, "操作失败")).toBe(expected);
  });

  it.each([
    null,
    " ",
    { token: "secret" },
    { message: {} },
    new Error("请求失败: [object Object]"),
  ])("无有效消息时只显示本地化提示 %#", (error) =>
    expect(getErrorMessage(error, "操作失败")).toBe("操作失败"),
  );
});
