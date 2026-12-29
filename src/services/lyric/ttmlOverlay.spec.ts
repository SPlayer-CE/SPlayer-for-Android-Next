import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";

const mocks = vi.hoisted(() => ({
  requestTTMLOverlay: vi.fn(),
  settings: {
    system: { lyric: { enableOnlineTTMLLyric: true } },
    lyric: {
      lyricSourcePreference: "auto",
      lyricSourceOrder: ["netease", "qqmusic", "kugou"],
      lyricFormatOrder: ["ttml", "yrc", "qrc", "lrc"],
      smartPreferOnline: false,
    },
  },
}));

vi.mock("./request", () => ({
  requestPlatformLyric: vi.fn(),
  requestStreamingLyric: vi.fn(),
  requestTTMLOverlay: (...args: unknown[]) => mocks.requestTTMLOverlay(...args),
}));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => mocks.settings,
}));
vi.mock("@/stores/plugins", () => ({
  usePluginsStore: () => ({ list: [] }),
}));

import { resolveTTMLOverlay, type OnlineResult } from "./resolve";

const track: Track = {
  id: "186016",
  source: "netease",
  title: "晴天",
  artists: [{ id: "a1", name: "周杰伦" }],
  duration: 269_000,
};

/** 构造多行 LRC 文本（行内容可控以触发 same 或 different 判定） */
const makeLrc = (prefix: string, timesOffsetMs = 0): string =>
  Array.from({ length: 8 }, (_, i) => {
    const ms = (i + 1) * 5000 + timesOffsetMs;
    const sec = Math.floor(ms / 1000);
    const frac = String(ms % 1000).padStart(3, "0");
    return `[00:${String(sec).padStart(2, "0")}.${frac}]${prefix}第${i + 1}句歌词内容完全不同`;
  }).join("\n");

/** 构造带时间戳的简易 TTML（每 5s 一行与 LRC 对应） */
const makeTtml = (prefix: string, timesOffsetMs = 0): string => {
  const lines = Array.from({ length: 8 }, (_, i) => {
    const ms = (i + 1) * 5000 + timesOffsetMs;
    const sec = Math.floor(ms / 1000);
    const frac = String(ms % 1000).padStart(3, "0");
    return `<p begin="${sec}.${frac.slice(0, 2)}" end="${sec + 4}">${prefix}第${i + 1}句歌词内容完全不同</p>`;
  }).join("");
  return `<tt xmlns="http://www.w3.org/ns/ttml"><body><div>${lines}</div></body></tt>`;
};

const onlineBaseline: OnlineResult = {
  source: { source: "online", format: "lrc", platform: "netease" },
  input: { content: makeLrc("基准") },
};

describe("resolveTTMLOverlay 搜索兜底相似度校验", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("平台 ID 直取（matchType=id）视为精确命中，不做相似度拦截", async () => {
    mocks.requestTTMLOverlay.mockImplementation(async (_track: unknown, platform: string) =>
      platform === "netease"
        ? { ok: true, data: makeTtml("完全不同的另一首歌"), matchType: "id" }
        : { ok: false, error: "not found" },
    );
    const res = await resolveTTMLOverlay(track, onlineBaseline);
    expect(res?.source.format).toBe("ttml");
    expect(res?.input.content).toContain("完全不同的另一首歌");
  });

  it("歌名搜索兜底内容匹配时通过校验，且优先选用 ID 直取结果", async () => {
    mocks.requestTTMLOverlay.mockImplementation(async (_track: unknown, platform: string) => {
      if (platform === "netease") {
        return { ok: true, data: makeTtml("基准"), matchType: "search" };
      }
      return {
        ok: true,
        data: '<tt><body><p begin="1" end="5">exact</p></body></tt>',
        matchType: "id",
      };
    });
    const res = await resolveTTMLOverlay(track, onlineBaseline);
    expect(res?.source.platform).toBe("qqmusic");
    expect(res?.input.content).toBe('<tt><body><p begin="1" end="5">exact</p></body></tt>');
  });

  it("歌名搜索兜底内容不匹配时拒绝覆盖返回 null", async () => {
    mocks.requestTTMLOverlay.mockImplementation(async (_track: unknown, platform: string) =>
      platform === "netease"
        ? { ok: true, data: makeTtml("苹果香蕉橘子电脑桌子"), matchType: "search" }
        : { ok: false, error: "not found" },
    );
    const res = await resolveTTMLOverlay(track, onlineBaseline);
    expect(res).toBeNull();
  });

  it("首个平台的搜索兜底未通过校验时继续尝试另一平台的候选", async () => {
    mocks.requestTTMLOverlay.mockImplementation(async (_track: unknown, platform: string) => {
      if (platform === "netease") {
        return { ok: true, data: makeTtml("错误版本歌词"), matchType: "search" };
      }
      return { ok: true, data: makeTtml("基准"), matchType: "search" };
    });
    const res = await resolveTTMLOverlay(track, onlineBaseline);
    expect(res?.source.platform).toBe("qqmusic");
  });

  it("歌名搜索兜底偏移在 10s 内时通过校验并附带 timeShiftMs 校正", async () => {
    mocks.requestTTMLOverlay.mockImplementation(async (_track: unknown, platform: string) =>
      platform === "netease"
        ? { ok: true, data: makeTtml("基准", 3000), matchType: "search" }
        : { ok: false, error: "not found" },
    );
    const res = await resolveTTMLOverlay(track, onlineBaseline);
    expect(res?.source.format).toBe("ttml");
    expect(res?.source.timeShiftMs).toBe(-3000);
  });
});
