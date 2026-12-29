import crypto from "node:crypto";
import type { MarketPlugin } from "../../shared/types/plugin";
import { PLUGIN_REGISTRY_URL } from "../../shared/defaults/plugin-api";
import { fetchScript } from "./android-net";
import { loadScript, type LoadedScript } from "./loader";

/** 市场索引内存缓存有效期（ms），避免多次更新检查重复拉取索引 */
export const MARKET_INDEX_TTL_MS = 5 * 60 * 1000;

const MARKET_SCRIPT_URL_PREFIX =
  "https://raw.githubusercontent.com/SPlayer-Dev/plugins/main/plugins/";
const MARKET_ENTRY_ID_RE = /^[a-z0-9][a-z0-9._-]*$/i;

export interface MarketScriptCandidate {
  loaded: LoadedScript;
  digest: string;
}

let cachedIndex: { fetchedAt: number; plugins: MarketPlugin[] } | null = null;
let pendingIndex: Promise<MarketPlugin[]> | null = null;

const isMarketPluginItem = (item: unknown): item is MarketPlugin => {
  if (!item || typeof item !== "object") return false;
  const entry = item as Partial<MarketPlugin>;
  return (
    typeof entry.id === "string" &&
    entry.id.length > 0 &&
    typeof entry.updateUrl === "string" &&
    entry.updateUrl.length > 0
  );
};

/**
 * 拉取官方市场索引并过滤无效条目，带 TTL 缓存与并发请求合并
 * @param force - 为 true 时忽略未过期缓存强制刷新
 * @returns 市场索引条目列表（保留条目原始大小写）
 */
export const fetchMarketIndex = async (force = false): Promise<MarketPlugin[]> => {
  if (!force && cachedIndex && Date.now() - cachedIndex.fetchedAt < MARKET_INDEX_TTL_MS) {
    return cachedIndex.plugins;
  }
  if (pendingIndex) return pendingIndex;

  const task: Promise<MarketPlugin[]> = (async () => {
    const raw = await fetchScript(PLUGIN_REGISTRY_URL, "error");
    const data = JSON.parse(raw) as { plugins?: unknown[] };
    const plugins = Array.isArray(data.plugins) ? data.plugins.filter(isMarketPluginItem) : [];
    cachedIndex = { fetchedAt: Date.now(), plugins };
    return plugins;
  })().finally(() => {
    pendingIndex = null;
  });
  pendingIndex = task;
  return task;
};

/** 清空市场索引内存缓存（供测试或外部主动刷新后调用） */
export const clearMarketIndexCache = (): void => {
  cachedIndex = null;
};

/**
 * 在指定列表中按忽略大小写查找唯一市场条目
 * @param plugins - 市场条目列表
 * @param id - 待查插件标识
 * @returns 唯一匹配的原始条目；未收录返回 undefined；存在大小写歧义时抛错
 */
export const findMarketEntryInList = (
  plugins: MarketPlugin[],
  id: string,
): MarketPlugin | undefined => {
  if (typeof id !== "string" || !id) return undefined;
  const canonicalId = id.toLowerCase();
  const matches = plugins.filter(
    (entry) => typeof entry.id === "string" && entry.id.toLowerCase() === canonicalId,
  );
  if (matches.length > 1) throw new Error("Ambiguous marketplace plugin ID");
  return matches[0];
};

/**
 * 从缓存或远端市场索引中查找忽略大小写的唯一匹配条目
 * @param id - 插件标识
 * @returns 匹配的原始市场条目，未收录返回 undefined
 */
export const findMarketEntry = async (id: string): Promise<MarketPlugin | undefined> =>
  findMarketEntryInList(await fetchMarketIndex(), id);

/**
 * 校验市场条目的下载地址是否指向官方仓库对应文件
 * @param entry - 市场条目
 * @returns 地址是否严格匹配官方仓库路径
 */
export const isOfficialMarketScriptUrl = (entry: MarketPlugin): boolean =>
  MARKET_ENTRY_ID_RE.test(entry.id) &&
  entry.updateUrl === `${MARKET_SCRIPT_URL_PREFIX}${entry.id}.js`;

/**
 * 只读取市场仓库的正式脚本，核对脚本身份与索引版本一致
 * @param entry - 官方索引中选中的条目
 * @returns 已解析的脚本与本次内容指纹
 */
export const readMarketScript = async (entry: MarketPlugin): Promise<MarketScriptCandidate> => {
  if (!isOfficialMarketScriptUrl(entry)) {
    throw new Error("Invalid marketplace script URL");
  }
  const raw = await fetchScript(entry.updateUrl, "error");
  const loaded = loadScript(raw, false);
  if (loaded.manifest.id !== entry.id.toLowerCase() || loaded.manifest.version !== entry.version) {
    throw new Error("Marketplace version changed; refresh and try again");
  }
  return {
    loaded,
    digest: crypto.createHash("sha256").update(raw).digest("hex"),
  };
};
