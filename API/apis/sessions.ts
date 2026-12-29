import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "fs";
import path from "path";
import { embeddedDataDir } from "../runtime-paths";
import { stripHeaderLineBreaks } from "./http";

export type SessionPlatform = "qqmusic" | "kugou";

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const sessionCache = new Map<
  SessionPlatform,
  { filePath: string; cookies: Record<string, string> }
>();

/** QM 会话代际计数器（单调递增，用于拦截并发刷新/校验误覆盖或误清空新会话） */
let qqmusicSessionGeneration = 0;

/**
 * 获取当前 QM 会话代际版本号
 * @returns 单调递增的代际编号
 */
export const getQQMusicSessionGeneration = (): number => qqmusicSessionGeneration;

const getSessionFilePath = (platform: SessionPlatform): string => {
  const baseDir = process.env["SP_CONFIG_DIR"] || embeddedDataDir;
  return path.join(baseDir, `${platform}-session.json`);
};

const sanitizeCookies = (input: unknown): Record<string, string> => {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out: Record<string, string> = {};
  for (const [rawKey, value] of Object.entries(input as Record<string, unknown>)) {
    const key = stripHeaderLineBreaks(rawKey).trim();
    if (!key || UNSAFE_KEYS.has(key)) continue;
    if (typeof value === "string") {
      out[key] = stripHeaderLineBreaks(value);
    } else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = String(value);
    }
  }
  return out;
};

const atomicWriteSession = (filePath: string, cookies: Record<string, string>): void => {
  const dir = path.dirname(filePath);
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const serialized = `${JSON.stringify({ cookies }, null, 2)}\n`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(tempPath, serialized, { encoding: "utf8", mode: 0o600 });
  try {
    renameSync(tempPath, filePath);
  } catch (firstError) {
    try {
      if (existsSync(filePath)) unlinkSync(filePath);
      renameSync(tempPath, filePath);
    } catch {
      try {
        writeFileSync(filePath, serialized, { encoding: "utf8", mode: 0o600 });
      } finally {
        try {
          if (existsSync(tempPath)) unlinkSync(tempPath);
        } catch {
          /* 清理临时文件失败可忽略 */
        }
      }
      console.warn("[embedded-api] 平台会话原子写失败，已降级覆盖写:", filePath, firstError);
    }
  }
};

/**
 * 读取指定平台的持久化会话凭据
 * @param platform - 音乐平台标识
 * @returns 凭据键值副本
 */
export const getSessionCookies = (platform: SessionPlatform): Record<string, string> => {
  const filePath = getSessionFilePath(platform);
  const cached = sessionCache.get(platform);
  if (cached && cached.filePath === filePath) {
    return { ...cached.cookies };
  }
  let cookies: Record<string, string> = {};
  try {
    if (existsSync(filePath)) {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { cookies?: unknown };
      cookies = sanitizeCookies(parsed?.cookies ?? parsed);
    }
  } catch (error) {
    console.warn(`[embedded-api] 读取 ${platform} 会话失败:`, error);
  }
  sessionCache.set(platform, { filePath, cookies });
  return { ...cookies };
};

/**
 * 持久化指定平台的会话凭据（空对象时删除文件）
 * @param platform - 音乐平台标识
 * @param cookies - 完整凭据键值表
 */
export const saveSessionCookies = (
  platform: SessionPlatform,
  cookies: Record<string, string>,
): void => {
  const filePath = getSessionFilePath(platform);
  const clean = sanitizeCookies(cookies);
  if (platform === "qqmusic") {
    qqmusicSessionGeneration += 1;
  }
  sessionCache.set(platform, { filePath, cookies: clean });
  try {
    if (Object.keys(clean).length === 0) {
      if (existsSync(filePath)) unlinkSync(filePath);
      return;
    }
    atomicWriteSession(filePath, clean);
  } catch (error) {
    console.warn(`[embedded-api] 持久化 ${platform} 会话失败:`, error);
  }
};

/**
 * 清除指定平台的会话凭据
 * @param platform - 音乐平台标识
 */
export const clearSessionCookies = (platform: SessionPlatform): void => {
  saveSessionCookies(platform, {});
};

/**
 * 替换 QM 会话凭据：先彻底清空旧 cookie 与 refresh token，再写入新会话
 * @param cookies - 新的完整凭据键值表
 */
export const replaceQQMusicCookies = (cookies: Record<string, string>): void => {
  clearSessionCookies("qqmusic");
  const clean = sanitizeCookies(cookies);
  if (Object.keys(clean).length > 0) {
    saveSessionCookies("qqmusic", clean);
  }
};
