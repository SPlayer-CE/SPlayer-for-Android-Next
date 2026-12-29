import type { KGSongUrlResponse } from "@shared/types/platform/kugou";
import { getSessionCookies } from "../../sessions";
import { getKgAppid, getKgClientver, isKugouConceptMode } from "../core/config";
import { getDeviceMid, signKey } from "../core/crypto";
import { ensureKugouDfid } from "../core/device";
import { kgGatewayRequest, KugouGatewayError } from "../core/request";
import { refreshKugouSession } from "../core/session";
import type { KGModule } from "../core/types";

/** 音质档位，按从低到高排序 */
const QUALITY_LEVELS = ["128", "320", "flac", "high"] as const;
type QualityLevel = (typeof QUALITY_LEVELS)[number];

const QUALITY_MAP: Record<string, QualityLevel> = {
  "hi-res": "high",
  lossless: "flac",
  hq: "320",
  sq: "128",
  lq: "128",
};

const RESOLVED_LEVEL = { "128": "lq", "320": "hq", flac: "lossless", high: "hi-res" } as const;

const parsePositiveInt = (value: unknown): number => {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }
  const text = String(value ?? "").trim();
  if (!/^[1-9]\d*$/.test(text)) return 0;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
};

/** 当请求 sq 命中酷狗 128 档时按 sq 回报，避免客户端将等效档误判为降档 */
const resolveOutputLevel = (quality: QualityLevel, requestedLevel: string): string => {
  if (quality === "128" && requestedLevel === "sq") return "sq";
  return RESOLVED_LEVEL[quality];
};

interface PrivilegeVariant {
  hash?: string;
  level?: number | string;
  quality?: number | string;
}

interface PrivilegeData {
  data?: Array<PrivilegeVariant & { relate_goods?: PrivilegeVariant[] }>;
}

interface PlaybackData {
  url?: string | string[];
  backup_url?: string | string[];
  backupUrl?: string | string[];
  extName?: string;
  extname?: string;
  isFreePart?: number | string | boolean;
  IsFreePart?: number | string | boolean;
  is_free_part?: number | string | boolean;
  priv_status?: number | string;
  hash_offset?: { end_ms?: number | string; end_byte?: number | string };
  fileSize?: number | string;
  filesize?: number | string;
  timelength?: number | string;
  duration_ms?: number | string;
  timeLength?: number | string;
  status?: number | string;
}

interface PlaybackResponse extends PlaybackData {
  data?: PlaybackData;
  errcode?: number;
  error?: string;
}

const isTrialStream = (data: PlaybackData, trackDurationMs: number): boolean => {
  const durationMs =
    Number(data.timelength) || Number(data.duration_ms) || Number(data.timeLength) * 1000;
  const endMs = Number(data.hash_offset?.end_ms);
  const endByte = Number(data.hash_offset?.end_byte);
  const fileSize = Number(data.fileSize ?? data.filesize);
  const explicitTrial =
    [data.isFreePart, data.IsFreePart, data.is_free_part].some(
      (flag) => String(flag) === "1" || flag === true || flag === "true",
    ) ||
    data.priv_status === 0 ||
    data.priv_status === "0";
  if (explicitTrial) return true;
  if (
    (endByte > 0 && endByte + 1024 < fileSize) ||
    (endMs > 0 && endMs + 4000 < (durationMs || trackDurationMs))
  ) {
    return true;
  }
  // 上游明确返回完整流（status=1 或已授权 priv_status）时，不再因搜索元数据时长与音源实际长度差异误判为试听
  if (Number(data.status) === 1 || Number(data.priv_status) > 0) return false;
  return durationMs > 0 && durationMs + 4000 < trackDurationMs;
};

const fetchLiteQualityOptions = async (
  hash: string,
  albumId: number,
): Promise<Map<QualityLevel, string>> => {
  const resp = await kgGatewayRequest<PrivilegeData>("/v2/get_res_privilege/lite", {
    method: "POST",
    headers: { "x-router": "media.store.kugou.com" },
    data: {
      appid: getKgAppid(),
      clientver: getKgClientver(),
      area_code: 1,
      behavior: "play",
      need_hash_offset: 1,
      relate: 1,
      support_verify: 1,
      resource: [{ type: "audio", page_id: 0, hash, album_id: albumId }],
      qualities: QUALITY_LEVELS,
    },
  });
  const options = new Map<QualityLevel, string>();
  for (const item of Array.isArray(resp?.data) ? resp.data : []) {
    const relate = Array.isArray(item.relate_goods) ? item.relate_goods : [];
    for (const variant of [item, ...relate]) {
      const quality = String(variant.quality ?? "")
        .trim()
        .toLowerCase() as QualityLevel;
      const variantHash = String(variant.hash ?? "")
        .trim()
        .toLowerCase();
      if (
        variantHash &&
        Number(variant.level) > 0 &&
        QUALITY_LEVELS.includes(quality) &&
        !options.has(quality)
      ) {
        options.set(quality, variantHash);
      }
    }
  }
  return options;
};

const requestUrl = async (
  hash: string,
  quality: string,
  albumId: number,
  audioId: number,
  userid: number,
  freePart: boolean,
): Promise<PlaybackResponse> => {
  const concept = isKugouConceptMode();
  return await kgGatewayRequest<PlaybackResponse>("/v5/url", {
    params: {
      album_id: albumId,
      area_code: 1,
      hash,
      ssa_flag: "is_fromtrack",
      version: 11430,
      page_id: concept ? 967177915 : 151369488,
      quality,
      album_audio_id: audioId,
      behavior: "play",
      pid: concept ? 411 : 2,
      cmd: 26,
      pidversion: 3001,
      IsFreePart: freePart ? 1 : 0,
      ppage_id: concept ? "356753938,823673182,967485191" : "463467626,350369493,788954147",
      cdnBackup: 1,
      module: "",
      clientver: 11430,
      key: signKey(hash, getDeviceMid(), userid),
    },
    headers: { "x-router": "trackercdn.kugou.com" },
  });
};

const resolveSongUrl = async (params: Parameters<KGModule>[0]): Promise<KGSongUrlResponse> => {
  const hash = String(params.hash ?? "")
    .trim()
    .toLowerCase();
  const session = getSessionCookies("kugou");
  const userid = parsePositiveInt(session.userid);
  const albumId = parsePositiveInt(params.albumId);
  const audioId = parsePositiveInt(params.audioId ?? params.extId);
  const rawDuration = Number(params.durationMs ?? 0);
  const durationMs = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
  const requestedLevel = String(params.level ?? "hq")
    .trim()
    .toLowerCase();
  const preferred = QUALITY_MAP[requestedLevel] ?? "320";
  const freePart = Boolean(params.freePart);

  const fallbackChain = QUALITY_LEVELS.slice(0, QUALITY_LEVELS.indexOf(preferred) + 1).reverse();
  let variants = new Map<QualityLevel, string>();
  if (session.token && session.userid) {
    try {
      variants = await fetchLiteQualityOptions(hash, albumId);
    } catch (err) {
      console.warn("[kg-song-url] privilege/lite 失败，回退原始 hash:", err);
    }
  }

  // 拿到 variants 后仅请求实际存在的档位，避免对不存在的档位发无效请求，并统一按小写去重
  const existingQualities =
    variants.size > 0 ? fallbackChain.filter((quality) => variants.has(quality)) : [];
  const activeChain = existingQualities.length > 0 ? existingQualities : fallbackChain;
  const seenCandidates = new Set<string>();
  const candidates: Array<{ hash: string; quality: QualityLevel }> = [];
  for (const quality of activeChain) {
    const variantHash = variants.get(quality)?.toLowerCase();
    const candidateHash = variantHash || hash;
    if (!candidateHash) continue;
    const dedupKey = `${quality}:${candidateHash}`;
    if (seenCandidates.has(dedupKey)) continue;
    seenCandidates.add(dedupKey);
    candidates.push({ hash: candidateHash, quality });
  }
  let trial: KGSongUrlResponse["data"];
  let lastResponse: PlaybackResponse = {};
  let lastError: unknown;
  for (const candidate of candidates) {
    let response: PlaybackResponse;
    try {
      response = await requestUrl(
        candidate.hash,
        candidate.quality,
        albumId,
        audioId,
        userid,
        freePart,
      );
    } catch (error) {
      if (error instanceof KugouGatewayError && error.sessionExpired) throw error;
      lastError = error;
      if (!(error instanceof KugouGatewayError)) break;
      continue;
    }
    lastResponse = response;
    const data = response.data ?? response;
    if ((data.extName ?? data.extname)?.toLowerCase() === "mp4") continue;
    const url = [data.url, data.backup_url, data.backupUrl]
      .flat()
      .find((value) => typeof value === "string" && /^https?:\/\//i.test(value));
    if (!url) continue;

    const isQualityFallback = candidate.quality !== preferred;
    const source = {
      url,
      level: resolveOutputLevel(candidate.quality, requestedLevel),
      isFallback: isQualityFallback,
    };
    if (freePart) return { code: 200, data: { ...source, isTrial: true, isFallback: true } };
    if (isTrialStream(data, durationMs)) {
      trial ??= { ...source, isTrial: true, isFallback: true };
      continue;
    }
    if (isQualityFallback) {
      console.info(`[kg-song-url] ${preferred} 不可用，降档至 ${candidate.quality}`);
    }
    return { code: 200, data: { ...source, isTrial: false } };
  }
  if (trial) return { code: 200, data: trial };
  if (lastError) throw lastError;
  return {
    code: Number(lastResponse.errcode ?? 500),
    message: String(lastResponse.error ?? ""),
    data: undefined,
  };
};

/**
 * 解析 KG 直链，并按需续期账号会话
 * @param params - 曲目标识及播放参数
 * @returns 可播放的直链与试听状态
 */
const songUrl: KGModule = async (params) => {
  if (!String(params.hash ?? "")) throw new Error("KG song hash missing");
  await ensureKugouDfid();
  const concept = isKugouConceptMode();
  await refreshKugouSession(getSessionCookies("kugou"), concept, true);
  const session = getSessionCookies("kugou");
  try {
    return await resolveSongUrl(params);
  } catch (error) {
    if (
      !(error instanceof KugouGatewayError && error.sessionExpired) ||
      !(await refreshKugouSession(session, concept))
    ) {
      throw error;
    }
    return await resolveSongUrl(params);
  }
};

export default songUrl;
