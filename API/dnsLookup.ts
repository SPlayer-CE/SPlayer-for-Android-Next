import { isIP } from "net";

export interface DnsLookupOptions {
  family?: number;
  hints?: number;
  all?: boolean;
  verbatim?: boolean;
}

export type DnsLookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | Array<{ address: string; family: number }>,
  family?: number,
) => void;

export type DnsLookupFn = (
  hostname: string,
  options?: number | DnsLookupOptions | DnsLookupCallback,
  callback?: DnsLookupCallback,
) => void;

export type DnsResolve4Fn = (
  hostname: string,
  callback: (err: NodeJS.ErrnoException | null, addresses: string[]) => void,
) => void;

/**
 * 判断主机名是否应跳过公共 DNS 查询并直接走系统 lookup。
 * 纯 IP 字面量（含 127.0.0.1 / 0.0.0.0 / ::1 等）与 localhost 本地域名不应发往外部 DNS，
 * 避免被 Fake-IP 代理或 DNS 劫持解析为非本机地址导致本地端口绑定 / 回环通信失败。
 */
export const shouldBypassPublicDns = (hostname: unknown): boolean => {
  if (typeof hostname !== "string") return true;
  const trimmed = hostname.trim();
  if (!trimmed) return true;

  // 兼容带方括号的 IPv6 字面量（如 [::1]）
  const bare = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  if (!bare || isIP(bare) !== 0) return true;

  const normalized = bare.toLowerCase().replace(/\.+$/, "");
  return normalized === "localhost" || normalized.endsWith(".localhost");
};

/**
 * 构建带公共 DNS 优先解析能力的 dns.lookup 包装函数。
 * 仅对外部域名走 resolve4，纯 IP / localhost / IPv6-only / all 模式直接透传原始 lookup。
 */
export const createPublicDnsLookup = (
  originalLookup: DnsLookupFn,
  resolve4: DnsResolve4Fn,
): DnsLookupFn => {
  return (hostname, options, callback) => {
    let normalizedOptions: DnsLookupOptions;
    let cb: DnsLookupCallback | undefined = callback;

    if (typeof options === "function") {
      cb = options;
      normalizedOptions = {};
    } else if (typeof options === "number") {
      // dns.lookup(hostname, family, callback) 签名归一化
      normalizedOptions = { family: options };
    } else {
      normalizedOptions = options ?? {};
    }

    if (
      shouldBypassPublicDns(hostname) ||
      normalizedOptions.family === 6 ||
      normalizedOptions.all
    ) {
      originalLookup(hostname, normalizedOptions, cb);
      return;
    }

    resolve4(hostname, (err, addresses) => {
      if (!err && addresses && addresses.length > 0) {
        cb?.(null, addresses[0], 4);
        return;
      }
      originalLookup(hostname, normalizedOptions, cb);
    });
  };
};
