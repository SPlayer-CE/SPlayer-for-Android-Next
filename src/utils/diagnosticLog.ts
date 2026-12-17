/**
 * 前端诊断日志采集。
 *
 * 在内存中保留有限条 console 输出与未捕获异常，导出日志时交给原生层写入文件。
 * 所有缓存都做了条数与长度限制，避免长时间运行占用过多内存。
 */

type DiagnosticLevel = "log" | "info" | "warn" | "error" | "debug";

interface DiagnosticEntry {
  time: number;
  level: DiagnosticLevel;
  text: string;
}

const MAX_ENTRIES = 400;
const MAX_ENTRY_LENGTH = 4000;

const entries: DiagnosticEntry[] = [];
let installed = false;

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max)}…(截断)` : value;

const stringifyArg = (arg: unknown): string => {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) {
    const header = `${arg.name}: ${arg.message}`;
    return arg.stack ? `${header}\n${arg.stack}` : header;
  }
  if (typeof arg === "bigint") return `${arg}n`;
  if (typeof arg === "symbol") return arg.toString();
  if (arg === undefined) return "undefined";
  if (arg === null) return "null";
  if (typeof arg === "object") {
    try {
      const seen = new WeakSet<object>();
      const json = JSON.stringify(arg, (_key, value: unknown) => {
        if (typeof value === "bigint") return `${value}n`;
        if (value instanceof Error) return `${value.name}: ${value.message}`;
        if (typeof value === "object" && value !== null) {
          if (seen.has(value)) return "[Circular]";
          seen.add(value);
        }
        return value;
      });
      if (json !== undefined) return json;
    } catch {
      // 含循环引用或抛错 getter 的对象退化为普通字符串
    }
  }
  try {
    return String(arg);
  } catch {
    return Object.prototype.toString.call(arg);
  }
};

const pushEntry = (level: DiagnosticLevel, args: unknown[]): void => {
  const text = truncate(args.map((arg) => stringifyArg(arg)).join(" "), MAX_ENTRY_LENGTH);
  entries.push({ time: Date.now(), level, text });
  if (entries.length > MAX_ENTRIES) {
    entries.splice(0, entries.length - MAX_ENTRIES);
  }
};

const formatTime = (time: number): string => {
  const date = new Date(time);
  const pad = (value: number, width = 2): string => String(value).padStart(width, "0");
  return (
    `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.` +
    `${pad(date.getMilliseconds(), 3)}`
  );
};

/** 安装前端日志采集（幂等），需在 installBridgeLogFilter 之后调用以跳过被过滤的桥接噪音 */
export const installDiagnosticLogCapture = (): void => {
  if (installed) return;
  installed = true;

  type LogMethod = (...args: unknown[]) => void;
  const target = console as unknown as Record<DiagnosticLevel, LogMethod>;
  const levels: DiagnosticLevel[] = ["log", "info", "warn", "error", "debug"];
  for (const level of levels) {
    const original = target[level].bind(console);
    target[level] = (...args: unknown[]) => {
      pushEntry(level, args);
      original(...args);
    };
  }

  window.addEventListener("error", (event) => {
    const location = event.filename ? ` @ ${event.filename}:${event.lineno}:${event.colno}` : "";
    const detail = event.error instanceof Error ? stringifyArg(event.error) : event.message;
    pushEntry("error", [`[window.error] ${detail}${location}`]);
  });
  window.addEventListener("unhandledrejection", (event) => {
    pushEntry("error", [`[unhandledrejection] ${stringifyArg(event.reason)}`]);
  });
};

/** 导出当前缓冲的前端日志文本（按时间正序） */
export const getFormattedDiagnosticLogs = (): string => {
  if (entries.length === 0) return "(本次运行暂无前端日志)";
  return entries
    .map((entry) => `[${formatTime(entry.time)}] [${entry.level.toUpperCase()}] ${entry.text}`)
    .join("\n");
};
