import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "fs";
import path from "path";
import type { LyricManualMatch } from "../../shared/types/lyrics";

/** 手动选择持久化上限，超出按最久未更新淘汰 */
export const MANUAL_MATCH_LIMIT = 500;

interface ManualMatchEntry {
  key: string;
  match: LyricManualMatch;
  updatedAt: number;
}

/**
 * 歌曲的手动选择存储键
 * @param source - 播放来源
 * @param id - 平台歌曲 id
 * @returns 唯一键
 */
export const buildManualMatchKey = (source: string, id: string): string => `${source}:${id}`;

/**
 * 手动歌词选择有界 JSON 存储（独立于 SQLite，原子写防半截文件）
 */
export class ManualMatchStore {
  private entries: ManualMatchEntry[] | null = null;

  /**
   * @param filePath - 存储文件绝对路径
   * @param limit - 最大保留条数
   */
  constructor(
    private readonly filePath: string,
    private readonly limit: number = MANUAL_MATCH_LIMIT,
  ) {}

  private load(): ManualMatchEntry[] {
    if (this.entries) return this.entries;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.filePath, "utf8"));
    } catch {
      this.entries = [];
      return this.entries;
    }
    if (!Array.isArray(parsed)) {
      this.entries = [];
      return this.entries;
    }
    this.entries = parsed.filter(
      (item): item is ManualMatchEntry =>
        !!item &&
        typeof item === "object" &&
        typeof (item as ManualMatchEntry).key === "string" &&
        !!item.match &&
        typeof item.match.id === "string",
    );
    return this.entries;
  }

  private persist(): void {
    const dir = path.dirname(this.filePath);
    mkdirSync(dir, { recursive: true });
    const payload = JSON.stringify(this.entries ?? [], null, 2);
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, payload, "utf8");
    try {
      renameSync(tmp, this.filePath);
    } catch {
      try {
        if (existsSync(this.filePath)) unlinkSync(this.filePath);
        renameSync(tmp, this.filePath);
      } catch {
        writeFileSync(this.filePath, payload, "utf8");
        try {
          if (existsSync(tmp)) unlinkSync(tmp);
        } catch {
          /* 忽略临时文件清理失败 */
        }
      }
    }
  }

  /** 读取某曲目的手动选择 */
  get(key: string): LyricManualMatch | null {
    return this.load().find((entry) => entry.key === key)?.match ?? null;
  }

  /** 写入某曲目的手动选择并置顶新鲜度 */
  set(key: string, match: LyricManualMatch): void {
    const entries = this.load().filter((entry) => entry.key !== key);
    entries.push({ key, match, updatedAt: Date.now() });
    while (entries.length > this.limit) entries.shift();
    this.entries = entries;
    this.persist();
  }

  /** 删除某曲目的手动选择 */
  clear(key: string): void {
    const entries = this.load();
    const next = entries.filter((entry) => entry.key !== key);
    if (next.length === entries.length) return;
    this.entries = next;
    this.persist();
  }
}
