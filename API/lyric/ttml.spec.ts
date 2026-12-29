import { describe, expect, it, vi } from "vitest";
import {
  AMLL_OFFICIAL_API,
  LEGACY_AMLL_MIRROR,
  TTML_SEARCH_CACHE_PLATFORM,
  buildMirrorTtmlUrl,
  buildOfficialTtmlGetPath,
  buildOfficialTtmlSearchPath,
  buildTtmlSearchCandidates,
  extractOfficialTtmlLyrics,
  extractOfficialTtmlSearchItems,
  requestOfficialTtml,
  resolveTtmlMirrorTemplate,
  ttmlCachePlatformKey,
} from "./ttml";

import { isValidTtmlLyric } from "../../shared/utils/lyric";

const noPrivateHost = () => false;

describe("isValidTtmlLyric", () => {
  it("拒绝 negative 哨兵、HTML 错误页、普通 LRC 与未闭合标签", () => {
    expect(isValidTtmlLyric("negative")).toBe(false);
    expect(isValidTtmlLyric("  negative  ")).toBe(false);
    expect(isValidTtmlLyric("")).toBe(false);
    expect(isValidTtmlLyric(null)).toBe(false);
    expect(isValidTtmlLyric("<html><body>404</body></html>")).toBe(false);
    expect(isValidTtmlLyric("[00:01.00]lrc")).toBe(false);
    expect(isValidTtmlLyric("<tt>unclosed")).toBe(false);
    expect(isValidTtmlLyric("<tt><body></body></tt>")).toBe(false);
  });

  it("接受带 XML 声明、标准命名空间且含 <p> 歌词行的 TTML", () => {
    const valid =
      '\uFEFF<?xml version="1.0" encoding="UTF-8"?><tt xmlns="http://www.w3.org/ns/ttml"><body><p begin="00:00.01" end="00:01">词</p></body></tt>';
    expect(isValidTtmlLyric(valid)).toBe(true);
  });
});

describe("resolveTtmlMirrorTemplate", () => {
  it("留空或旧默认镜像均回落到官方 API（空模板）", () => {
    expect(resolveTtmlMirrorTemplate("", "", noPrivateHost)).toBe("");
    expect(resolveTtmlMirrorTemplate(undefined, "", noPrivateHost)).toBe("");
    expect(resolveTtmlMirrorTemplate(LEGACY_AMLL_MIRROR, "", noPrivateHost)).toBe("");
    // 老用户持久化保存了旧默认地址时同样迁移到官方源
    expect(
      resolveTtmlMirrorTemplate(LEGACY_AMLL_MIRROR, "https://mirror.example/%s", noPrivateHost),
    ).toBe("");
  });

  it("自定义公网镜像只需包含 %s，%p 可选", () => {
    expect(resolveTtmlMirrorTemplate("https://mirror.example/%p/%s.ttml", "", noPrivateHost)).toBe(
      "https://mirror.example/%p/%s.ttml",
    );
    expect(resolveTtmlMirrorTemplate("https://mirror.example/%s", "", noPrivateHost)).toBe(
      "https://mirror.example/%s",
    );
  });

  it("拒绝私网模板与缺少 %s 的模板以防 SSRF 或无效请求", () => {
    const privateHost = (host: string) => host === "127.0.0.1" || host.startsWith("192.168.");
    expect(resolveTtmlMirrorTemplate("http://192.168.1.10/%s", "", privateHost)).toBe("");
    expect(resolveTtmlMirrorTemplate("http://127.0.0.1/%s", "", privateHost)).toBe("");
    expect(
      resolveTtmlMirrorTemplate("https://mirror.example/no-placeholder", "", noPrivateHost),
    ).toBe("");
    expect(resolveTtmlMirrorTemplate("not a url", "", noPrivateHost)).toBe("");
  });
});

describe("URL 与缓存键构造", () => {
  it("缓存平台键带版本前缀以隔离旧 72h 负缓存", () => {
    expect(ttmlCachePlatformKey("netease")).toBe("v2_netease");
    expect(ttmlCachePlatformKey("qqmusic")).toBe("v2_qqmusic");
    expect(TTML_SEARCH_CACHE_PLATFORM).toBe("v2_search");
  });

  it("官方按平台 ID 查询仅支持 netease 与 qqmusic", () => {
    expect(buildOfficialTtmlGetPath("netease", "186016")).toBe("get?ncmMusicId=186016");
    expect(buildOfficialTtmlGetPath("qqmusic", "mid+1")).toBe("get?qqMusicId=mid%2B1");
    expect(buildOfficialTtmlGetPath("kugou", "123")).toBeNull();
  });

  it("镜像 URL 替换 %p 与 %s 并编码 ID", () => {
    expect(buildMirrorTtmlUrl("https://m.example/%p/%s.ttml?k=%s", "netease", "a/b")).toBe(
      "https://m.example/ncm-lyrics/a%2Fb.ttml?k=a%2Fb",
    );
    expect(buildMirrorTtmlUrl("https://m.example/%p/%s", "qqmusic", "003")).toBe(
      "https://m.example/qq-lyrics/003",
    );
  });
});

describe("官方响应解析与候选展开", () => {
  it("extractOfficialTtmlLyrics 只返回合法 TTML XML，拒绝 negative 哨兵与 HTML 错误页", () => {
    const validXml =
      '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="00:01.0" end="00:02.0">hi</p></div></body></tt>';
    expect(extractOfficialTtmlLyrics({ status: 200, data: { lyrics: validXml } })).toBe(validXml);
    expect(extractOfficialTtmlLyrics({ status: 200, data: { lyrics: "negative" } })).toBeNull();
    expect(
      extractOfficialTtmlLyrics({ status: 200, data: { lyrics: "<html>404</html>" } }),
    ).toBeNull();
    expect(extractOfficialTtmlLyrics({ status: 200, data: { lyrics: "   " } })).toBeNull();
    expect(extractOfficialTtmlLyrics({ status: 404 })).toBeNull();
    expect(extractOfficialTtmlLyrics(null)).toBeNull();
  });

  it("搜索路径编码中文歌名并展开多歌名候选", () => {
    const path = buildOfficialTtmlSearchPath("晴 天");
    expect(path).toContain("musicName=");
    expect(path).toContain("pageSize=50");
    expect(path).not.toContain("晴");

    const items = extractOfficialTtmlSearchItems({
      status: 200,
      data: {
        items: [
          {
            id: 1001,
            musicNames: ["晴天", "Sunny"],
            artistNames: ["周杰伦", "Jay"],
            albumNames: ["叶惠美"],
          },
          { id: 1002, musicNames: ["晴天"], artistNames: [], albumNames: [] },
          { musicNames: ["无 id 项"], artistNames: ["X"] },
        ],
      },
    });
    expect(items).toHaveLength(3);
    expect(buildTtmlSearchCandidates(items)).toEqual([
      { name: "晴天", artist: "周杰伦&Jay", album: "叶惠美", extra: "1001" },
      { name: "Sunny", artist: "周杰伦&Jay", album: "叶惠美", extra: "1001" },
      { name: "晴天", artist: "", album: undefined, extra: "1002" },
    ]);
    expect(extractOfficialTtmlSearchItems({})).toEqual([]);
  });
});

describe("requestOfficialTtml", () => {
  it("拼接官方完整地址并合并同路径在途请求，完成后释放去重项", async () => {
    const deferred: { resolve?: (value: unknown) => void } = {};
    const requestJson = vi.fn(
      () =>
        new Promise((resolve) => {
          deferred.resolve = resolve;
        }),
    );
    const p1 = requestOfficialTtml(requestJson, "get?ncmMusicId=186016");
    const p2 = requestOfficialTtml(requestJson, "get?ncmMusicId=186016");
    await Promise.resolve();
    expect(requestJson).toHaveBeenCalledTimes(1);
    expect(requestJson).toHaveBeenCalledWith(`${AMLL_OFFICIAL_API}/get?ncmMusicId=186016`);

    deferred.resolve?.({ data: { lyrics: "ok" } });
    await expect(p1).resolves.toEqual({ data: { lyrics: "ok" } });
    await expect(p2).resolves.toEqual({ data: { lyrics: "ok" } });

    // settle 后再次请求应重新发起，证明 inflight 未残留
    const again = requestOfficialTtml(requestJson, "get?ncmMusicId=186016");
    await Promise.resolve();
    expect(requestJson).toHaveBeenCalledTimes(2);
    deferred.resolve?.({ data: { lyrics: "ok2" } });
    await again;
  });

  it("底层非 200 拒绝时原样透传带 statusCode 的错误供调用方区分 404 与临时故障", async () => {
    const err = Object.assign(new Error("HTTP 404"), { statusCode: 404 });
    const requestJson = vi.fn().mockRejectedValue(err);
    await expect(requestOfficialTtml(requestJson, "get?ncmMusicId=999")).rejects.toBe(err);
    // 失败后 inflight 已清理，允许后续重试
    await expect(requestOfficialTtml(requestJson, "get?ncmMusicId=999")).rejects.toBe(err);
    expect(requestJson).toHaveBeenCalledTimes(2);
  });
});
