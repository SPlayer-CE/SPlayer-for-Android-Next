/**
 * QM 内嵌 API 服务入口
 *
 * 统一入口：callQQMusic(name, params)
 */

import { createHash } from "crypto";
import { hasOwn } from "../http";
import {
  clearQQMusicCookies as clearCookies,
  mergeQQMusicCookies as mergeCookies,
  replaceQQMusicCookies as replaceCookies,
} from "./core/request";
import type { QMParams } from "./core/types";
import { modules } from "./modules";

/** 2 分钟响应缓存 */
const DEFAULT_TTL = 2 * 60 * 1000;
const MAX_ENTRIES = 200;

interface CacheEntry {
  value: unknown;
  expireAt: number;
}

const cache = new Map<string, CacheEntry>();

const NON_CACHEABLE: ReadonlySet<string> = new Set([
  "user_detail",
  "song_url",
  "comment",
  "login_qr_key",
  "login_qr_check",
]);

const hashParams = (params: unknown): string =>
  createHash("md5")
    .update(JSON.stringify(params ?? {}))
    .digest("hex")
    .slice(0, 8);

const cacheGet = (key: string): unknown => {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expireAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, hit);
  return hit.value;
};

const cacheSet = (key: string, value: unknown, ttl = DEFAULT_TTL): void => {
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expireAt: Date.now() + ttl });
};

const shouldCacheResult = (name: string, value: unknown): boolean => {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  // 不缓存非 200 响应
  if (typeof record.code === "number" && record.code !== 200) return false;
  // 不缓存空搜索结果
  if (name === "search") {
    if (Array.isArray(record.songs) && record.songs.length === 0) return false;
    if (Array.isArray(record.albums) && record.albums.length === 0) return false;
    if (Array.isArray(record.artists) && record.artists.length === 0) return false;
    if (Array.isArray(record.playlists) && record.playlists.length === 0) return false;
  }
  return true;
};

export const clearQQMusicCache = (): void => {
  cache.clear();
};

export const mergeQQMusicCookies = (cookies: Record<string, string>): void => {
  mergeCookies(cookies);
  clearQQMusicCache();
};

export const replaceQQMusicCookies = (cookies: Record<string, string>): void => {
  replaceCookies(cookies);
  clearQQMusicCache();
};

export const clearQQMusicCookies = (): void => {
  clearCookies();
  clearQQMusicCache();
};

/**
 * 调用任意 QM API
 * @param name - 模块名称（search / album / artist / song_info / song_list / song_url / lyric / match / leaderboard / comment / user_detail / login_qr_*）
 * @param params - 业务参数
 * @returns 业务数据
 */
export const callQQMusic = async <T = unknown>(name: string, params: QMParams = {}): Promise<T> => {
  const fn = hasOwn(modules, name) ? modules[name] : undefined;
  if (!fn) throw new Error(`unknown qm api: ${name}`);

  if (NON_CACHEABLE.has(name)) return (await fn(params)) as T;

  const key = `${name}|${hashParams(params)}`;
  const hit = cacheGet(key);
  if (hit !== undefined) return hit as T;

  const value = (await fn(params)) as T;
  if (shouldCacheResult(name, value)) {
    cacheSet(key, value);
  }
  return value;
};
