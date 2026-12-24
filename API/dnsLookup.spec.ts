import { describe, expect, it, vi } from "vitest";
import { createPublicDnsLookup, shouldBypassPublicDns, type DnsLookupFn } from "./dnsLookup";

describe("shouldBypassPublicDns", () => {
  it("纯 IPv4 / IPv6 字面量应直接跳过公共 DNS", () => {
    expect(shouldBypassPublicDns("127.0.0.1")).toBe(true);
    expect(shouldBypassPublicDns("0.0.0.0")).toBe(true);
    expect(shouldBypassPublicDns("192.168.1.10")).toBe(true);
    expect(shouldBypassPublicDns("::1")).toBe(true);
    expect(shouldBypassPublicDns("[::1]")).toBe(true);
    expect(shouldBypassPublicDns("::")).toBe(true);
  });

  it("localhost 及其子域与空值应直接跳过公共 DNS", () => {
    expect(shouldBypassPublicDns("localhost")).toBe(true);
    expect(shouldBypassPublicDns("LOCALHOST")).toBe(true);
    expect(shouldBypassPublicDns("localhost.")).toBe(true);
    expect(shouldBypassPublicDns("api.localhost")).toBe(true);
    expect(shouldBypassPublicDns("api.localhost.")).toBe(true);
    expect(shouldBypassPublicDns("")).toBe(true);
    expect(shouldBypassPublicDns("   ")).toBe(true);
    expect(shouldBypassPublicDns(null)).toBe(true);
  });

  it("普通外部域名不跳过公共 DNS", () => {
    expect(shouldBypassPublicDns("music.163.com")).toBe(false);
    expect(shouldBypassPublicDns("interface.music.163.com")).toBe(false);
    expect(shouldBypassPublicDns("localhost.example.com")).toBe(false);
  });
});

describe("createPublicDnsLookup", () => {
  it("监听或访问 127.0.0.1 / localhost 时不调用 resolve4，避免被 Fake-IP 篡改", () => {
    const originalLookup = vi.fn<DnsLookupFn>((host, _opts, cb) => {
      cb?.(null, host === "localhost" ? "127.0.0.1" : host, 4);
    });
    const fakeIpResolve4 = vi.fn((_host, cb) => {
      cb(null, ["198.18.0.14"]);
    });

    const lookup = createPublicDnsLookup(originalLookup, fakeIpResolve4);

    const cbIp = vi.fn();
    lookup("127.0.0.1", cbIp);
    expect(fakeIpResolve4).not.toHaveBeenCalled();
    expect(originalLookup).toHaveBeenCalledWith("127.0.0.1", {}, cbIp);
    expect(cbIp).toHaveBeenCalledWith(null, "127.0.0.1", 4);

    const cbLocalhost = vi.fn();
    lookup("localhost", { family: 4 }, cbLocalhost);
    expect(fakeIpResolve4).not.toHaveBeenCalled();
    expect(originalLookup).toHaveBeenCalledWith("localhost", { family: 4 }, cbLocalhost);
    expect(cbLocalhost).toHaveBeenCalledWith(null, "127.0.0.1", 4);
  });

  it("外部域名优先走 resolve4 并返回首条 IPv4 结果", () => {
    const originalLookup = vi.fn<DnsLookupFn>();
    const resolve4 = vi.fn((_host, cb) => {
      cb(null, ["59.111.181.60", "59.111.181.61"]);
    });

    const lookup = createPublicDnsLookup(originalLookup, resolve4);
    const cb = vi.fn();
    lookup("music.163.com", 4, cb);

    expect(resolve4).toHaveBeenCalledWith("music.163.com", expect.any(Function));
    expect(originalLookup).not.toHaveBeenCalled();
    expect(cb).toHaveBeenCalledWith(null, "59.111.181.60", 4);
  });

  it("resolve4 失败或为空时回退到 originalLookup", () => {
    const originalLookup = vi.fn<DnsLookupFn>((_host, _opts, cb) => {
      cb?.(null, "1.2.3.4", 4);
    });
    const resolve4 = vi.fn((_host, cb) => {
      cb(new Error("ETIMEDOUT") as NodeJS.ErrnoException, []);
    });

    const lookup = createPublicDnsLookup(originalLookup, resolve4);
    const cb = vi.fn();
    lookup("music.163.com", cb);

    expect(resolve4).toHaveBeenCalledTimes(1);
    expect(originalLookup).toHaveBeenCalledWith("music.163.com", {}, cb);
    expect(cb).toHaveBeenCalledWith(null, "1.2.3.4", 4);
  });

  it("family=6 或 all=true 时直接回退到 originalLookup", () => {
    const originalLookup = vi.fn<DnsLookupFn>();
    const resolve4 = vi.fn();
    const lookup = createPublicDnsLookup(originalLookup, resolve4);

    const cbV6 = vi.fn();
    lookup("music.163.com", 6, cbV6);
    expect(originalLookup).toHaveBeenCalledWith("music.163.com", { family: 6 }, cbV6);

    const cbAll = vi.fn();
    lookup("music.163.com", { all: true }, cbAll);
    expect(originalLookup).toHaveBeenCalledWith("music.163.com", { all: true }, cbAll);

    expect(resolve4).not.toHaveBeenCalled();
  });
});
