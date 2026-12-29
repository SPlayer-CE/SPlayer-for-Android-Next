import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MarketPlugin } from "../../shared/types/plugin";
import { PLUGIN_REGISTRY_URL } from "../../shared/defaults/plugin-api";
import {
  MARKET_INDEX_TTL_MS,
  clearMarketIndexCache,
  fetchMarketIndex,
  findMarketEntry,
  findMarketEntryInList,
  isOfficialMarketScriptUrl,
  readMarketScript,
} from "./market";

const mocks = vi.hoisted(() => ({
  fetchScript: vi.fn(),
}));

vi.mock("./android-net", () => ({
  fetchScript: mocks.fetchScript,
}));

const officialUrl = (id: string): string =>
  `https://raw.githubusercontent.com/SPlayer-Dev/plugins/main/plugins/${id}.js`;

const makeEntry = (id: string, version = "1.0.0", updateUrl = officialUrl(id)): MarketPlugin => ({
  id,
  name: id,
  author: "tester",
  type: "source",
  version,
  description: "",
  homepage: "",
  updateUrl,
});

const makeScript = (id: string, version: string, marker = ""): string =>
  `/**\n * @name Example\n * @id ${id}\n * @version ${version}\n */\n// ${marker}`;

describe("插件市场索引与来源校验", () => {
  beforeEach(() => {
    clearMarketIndexCache();
    mocks.fetchScript.mockReset();
  });

  it("市场索引过滤无效条目并合并并发请求、按 TTL 复用缓存", async () => {
    const valid = makeEntry("Test.Example");
    mocks.fetchScript.mockResolvedValue(
      JSON.stringify({
        plugins: [
          valid,
          { id: "", updateUrl: officialUrl("empty") },
          { id: 123, updateUrl: officialUrl("num") },
          { id: "no-url" },
          { id: "bad-url", updateUrl: 123 },
          null,
        ],
      }),
    );

    const [first, second] = await Promise.all([fetchMarketIndex(), fetchMarketIndex()]);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(first[0].id).toBe("Test.Example");
    expect(first[0].updateUrl).toBe(officialUrl("Test.Example"));
    expect(mocks.fetchScript).toHaveBeenCalledTimes(1);
    expect(mocks.fetchScript).toHaveBeenCalledWith(PLUGIN_REGISTRY_URL, "error");

    await fetchMarketIndex();
    expect(mocks.fetchScript).toHaveBeenCalledTimes(1);

    await fetchMarketIndex(true);
    expect(mocks.fetchScript).toHaveBeenCalledTimes(2);

    const now = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(now + MARKET_INDEX_TTL_MS + 1);
    await fetchMarketIndex();
    expect(mocks.fetchScript).toHaveBeenCalledTimes(3);
    nowSpy.mockRestore();
  });

  it("忽略大小写唯一匹配市场条目，歧义时拒绝并保留原始 URL", async () => {
    const entry = makeEntry("Test.Example");
    mocks.fetchScript.mockResolvedValue(JSON.stringify({ plugins: [entry] }));

    expect(await findMarketEntry("test.example")).toEqual(entry);
    expect(await findMarketEntry("TEST.EXAMPLE")).toEqual(entry);
    expect((await findMarketEntry("test.example"))?.updateUrl).toBe(officialUrl("Test.Example"));

    const ambiguous = [entry, makeEntry("test.example")];
    expect(() => findMarketEntryInList(ambiguous, "test.example")).toThrow(/Ambiguous/);
    expect(findMarketEntryInList(ambiguous, "other")).toBeUndefined();
    expect(findMarketEntryInList(ambiguous, "")).toBeUndefined();
  });

  it("大小写歧义的市场条目在异步查询时抛错", async () => {
    mocks.fetchScript.mockResolvedValue(
      JSON.stringify({
        plugins: [makeEntry("Test.Example"), makeEntry("test.example")],
      }),
    );
    await expect(findMarketEntry("test.example")).rejects.toThrow(/Ambiguous/);
  });

  it("读取市场脚本使用原始大小写地址，校验脚本 ID 与索引版本并计算指纹", async () => {
    const entry = makeEntry("Test.Example", "1.2.0");
    mocks.fetchScript.mockResolvedValue(makeScript("test.example", "1.2.0", "content-a"));

    const candidate = await readMarketScript(entry);
    expect(candidate.loaded.manifest.id).toBe("test.example");
    expect(candidate.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(mocks.fetchScript).toHaveBeenCalledWith(officialUrl("Test.Example"), "error");

    mocks.fetchScript.mockClear();
    await expect(
      readMarketScript({ ...entry, updateUrl: "https://evil.example/test.example.js" }),
    ).rejects.toThrow(/Invalid marketplace script URL/);
    expect(mocks.fetchScript).not.toHaveBeenCalled();

    mocks.fetchScript.mockResolvedValueOnce(makeScript("test.other", "1.2.0"));
    await expect(readMarketScript(entry)).rejects.toThrow(/Marketplace version changed/);

    mocks.fetchScript.mockResolvedValueOnce(makeScript("test.example", "1.2.1"));
    await expect(readMarketScript(entry)).rejects.toThrow(/Marketplace version changed/);

    expect(isOfficialMarketScriptUrl(entry)).toBe(true);
    expect(isOfficialMarketScriptUrl({ ...entry, id: "../escape" })).toBe(false);
  });
});
