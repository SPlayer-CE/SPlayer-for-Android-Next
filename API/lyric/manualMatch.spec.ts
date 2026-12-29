import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { buildManualMatchKey, ManualMatchStore } from "./manualMatch";
import type { LyricManualMatch } from "../../shared/types/lyrics";

const tempDirs: string[] = [];

const createStore = (limit?: number): { store: ManualMatchStore; file: string } => {
  const dir = mkdtempSync(path.join(tmpdir(), "splayer-lyric-manual-"));
  tempDirs.push(dir);
  const file = path.join(dir, "manual.json");
  return { store: new ManualMatchStore(file, limit), file };
};

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const sample = (id: string): LyricManualMatch => ({
  platform: "netease",
  id,
  name: `歌曲${id}`,
  artist: "歌手",
  duration: 200_000,
});

describe("ManualMatchStore", () => {
  it("写入后可跨实例读取，清除后返回 null", () => {
    const { store, file } = createStore();
    const key = buildManualMatchKey("netease", "123");
    expect(store.get(key)).toBeNull();
    store.set(key, sample("456"));
    expect(new ManualMatchStore(file).get(key)).toEqual(sample("456"));
    store.clear(key);
    expect(new ManualMatchStore(file).get(key)).toBeNull();
  });

  it("超过上限时按最旧更新顺序淘汰", () => {
    const { store } = createStore(2);
    store.set("a", sample("1"));
    store.set("b", sample("2"));
    store.set("c", sample("3"));
    expect(store.get("a")).toBeNull();
    expect(store.get("b")?.id).toBe("2");
    expect(store.get("c")?.id).toBe("3");
  });
});
