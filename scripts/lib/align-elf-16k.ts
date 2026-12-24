import { readFile, writeFile } from "node:fs/promises";

const PT_LOAD = 1;
const SHT_NOBITS = 8;
const ALIGN_16K = 0x4000;

interface LoadSegment {
  oldOff: number;
  newOff: number;
  vaddr: number;
  filesz: number;
  memsz: number;
  align: number;
  phdr: Buffer;
}

const alignUp = (value: number, alignment: number): number =>
  Math.ceil(value / alignment) * alignment;

/**
 * 将已链接的 ELF 共享库重排为 16KB 页对齐。
 * 仅调整 PT_LOAD 的文件偏移（p_offset）与对齐粒度（p_align）为 16KB，保持全部虚拟地址不变，
 * 并同步修正其他程序头与节头的文件偏移；虚拟地址全部保持不变，代码与重定位无需改动。
 * 返回 null 表示所有 PT_LOAD 已经满足 16KB 对齐（幂等跳过）。
 */
export const realignElf16k = (data: Buffer): Buffer | null => {
  if (
    data.length < 64 ||
    data[0] !== 0x7f ||
    data[1] !== 0x45 ||
    data[2] !== 0x4c ||
    data[3] !== 0x46
  ) {
    throw new Error("Invalid ELF header");
  }
  const is64 = data[4] === 2;
  if (!is64 && data[4] !== 1) throw new Error("Unknown ELF class");
  if (data[5] !== 1) throw new Error("Only little-endian ELF is supported");

  const u16 = (b: Buffer, off: number): number => b.readUInt16LE(off);
  const u32 = (b: Buffer, off: number): number => b.readUInt32LE(off);
  const u64 = (b: Buffer, off: number): number => Number(b.readBigUInt64LE(off));
  const getW = (b: Buffer, off: number): number => (is64 ? u64(b, off) : u32(b, off));
  const putW = (b: Buffer, off: number, val: number): void => {
    if (is64) b.writeBigUInt64LE(BigInt(val), off);
    else b.writeUInt32LE(val, off);
  };

  const ePhoff = is64 ? u64(data, 0x20) : u32(data, 0x1c);
  const eShoff = is64 ? u64(data, 0x28) : u32(data, 0x20);
  const eEhsize = u16(data, 0x34);
  const ePhentsize = u16(data, is64 ? 0x36 : 0x2a);
  const ePhnum = u16(data, is64 ? 0x38 : 0x2c);
  const eShentsize = u16(data, is64 ? 0x3a : 0x2e);
  const eShnum = u16(data, is64 ? 0x3c : 0x30);

  const phTypeOff = 0;
  const phOffOff = is64 ? 8 : 4;
  const phVaOff = is64 ? 16 : 8;
  const phFileszOff = is64 ? 32 : 16;
  const phMemszOff = is64 ? 40 : 20;
  const phAlignOff = is64 ? 48 : 28;

  const phdrs: { pos: number; buf: Buffer }[] = [];
  const loads: LoadSegment[] = [];
  for (let i = 0; i < ePhnum; i++) {
    const pos = ePhoff + i * ePhentsize;
    const buf = Buffer.from(data.subarray(pos, pos + ePhentsize));
    phdrs.push({ pos, buf });
    if (buf.readUInt32LE(phTypeOff) === PT_LOAD) {
      loads.push({
        oldOff: getW(buf, phOffOff),
        newOff: 0,
        vaddr: getW(buf, phVaOff),
        filesz: getW(buf, phFileszOff),
        memsz: getW(buf, phMemszOff),
        align: getW(buf, phAlignOff),
        phdr: buf,
      });
    }
  }

  const alreadyAligned = loads.every(
    (l) => l.align >= ALIGN_16K && l.oldOff % ALIGN_16K === l.vaddr % ALIGN_16K,
  );
  if (alreadyAligned) return null;

  const sortedLoads = [...loads].sort((a, b) => a.vaddr - b.vaddr);
  let cursor = 0;
  for (const l of sortedLoads) {
    // 优先令 p_offset === p_vaddr（恒等映射），任意共享页映射到的文件内容也完全一致
    let newOff: number;
    if (l.vaddr >= cursor) {
      newOff = l.vaddr;
    } else {
      newOff = Math.floor(cursor / ALIGN_16K) * ALIGN_16K + (l.vaddr % ALIGN_16K);
      if (newOff < cursor) newOff += ALIGN_16K;
    }
    l.newOff = newOff;
    l.align = Math.max(l.align, ALIGN_16K);
    putW(l.phdr, phOffOff, l.newOff);
    putW(l.phdr, phAlignOff, l.align);
    cursor = newOff + l.filesz;
  }

  const mapOldOffset = (oldOff: number, size: number): number | null => {
    for (const l of sortedLoads) {
      if (oldOff >= l.oldOff && oldOff + size <= l.oldOff + l.filesz) {
        return l.newOff + (oldOff - l.oldOff);
      }
    }
    return null;
  };

  // 非 PT_LOAD 程序头（如 PT_DYNAMIC、PT_NOTE）同步修正 p_offset
  for (const { buf } of phdrs) {
    if (buf.readUInt32LE(phTypeOff) === PT_LOAD) continue;
    const oldOff = getW(buf, phOffOff);
    const fsz = getW(buf, phFileszOff);
    if (oldOff === 0 || fsz === 0) continue;
    const mapped = mapOldOffset(oldOff, fsz);
    if (mapped !== null) putW(buf, phOffOff, mapped);
  }

  const shTypeOff = 4;
  const shOffOff = is64 ? 24 : 16;
  const shSizeOff = is64 ? 32 : 20;
  const shAlignOff = is64 ? 48 : 32;

  const sectionHeaders: Buffer[] = [];
  for (let i = 0; i < eShnum; i++) {
    const pos = eShoff + i * eShentsize;
    sectionHeaders.push(Buffer.from(data.subarray(pos, pos + eShentsize)));
  }

  let dataEnd = Math.max(eEhsize, ePhoff + ePhnum * ePhentsize);
  for (const l of loads) dataEnd = Math.max(dataEnd, l.newOff + l.filesz);
  let tailCursor = dataEnd;
  const movedSections: { raw: Buffer; newOff: number }[] = [];

  for (const sh of sectionHeaders) {
    const type = sh.readUInt32LE(shTypeOff);
    if (type === 0) continue; // SHT_NULL
    const oldShOff = getW(sh, shOffOff);
    const shSize = getW(sh, shSizeOff);
    if (type === SHT_NOBITS) {
      putW(sh, shOffOff, dataEnd);
      continue;
    }
    const mapped = oldShOff >= 0 ? mapOldOffset(oldShOff, shSize) : null;
    if (mapped !== null) {
      putW(sh, shOffOff, mapped);
    } else if (shSize > 0) {
      const align = Math.min(Math.max(1, getW(sh, shAlignOff)), 64);
      const newOff = alignUp(tailCursor, align);
      movedSections.push({ raw: Buffer.from(data.subarray(oldShOff, oldShOff + shSize)), newOff });
      putW(sh, shOffOff, newOff);
      tailCursor = newOff + shSize;
    }
  }

  const newShoff = alignUp(Math.max(tailCursor, dataEnd), 8);
  const out = Buffer.alloc(newShoff + eShnum * eShentsize);

  for (const l of loads) {
    data.copy(out, l.newOff, l.oldOff, l.oldOff + l.filesz);
  }
  for (const { raw, newOff } of movedSections) {
    raw.copy(out, newOff);
  }
  // 段 0 的文件数据包含原始 ELF 头与程序头表，补丁头必须在其复制完成后再写入
  data.copy(out, 0, 0, eEhsize);
  for (const { pos, buf } of phdrs) {
    buf.copy(out, pos);
  }
  if (is64) out.writeBigUInt64LE(BigInt(newShoff), 0x28);
  else out.writeUInt32LE(newShoff, 0x20);

  sectionHeaders.forEach((sh, i) => {
    sh.copy(out, newShoff + i * eShentsize);
  });

  return out;
};

/** 若 ELF 尚未满足 16KB 对齐则原地重排并返回 true，否则返回 false */
export const alignElf16kFile = async (filePath: string): Promise<boolean> => {
  const input = await readFile(filePath);
  const output = realignElf16k(input);
  if (!output) return false;
  await writeFile(filePath, output);
  return true;
};

const CMAKE_16K_SNIPPET =
  "# 16KB 页大小 ELF 段对齐（Android 15+ 16KB 设备要求）\n" +
  'set(CMAKE_SHARED_LINKER_FLAGS "${CMAKE_SHARED_LINKER_FLAGS} -Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384")\n';

/** 为 CMakeLists.txt 注入 16KB 链接参数（幂等），返回是否有修改 */
export const ensureCmake16kContent = (content: string): string => {
  if (content.includes("max-page-size=16384")) return content;
  return content.replace(/(cmake_minimum_required\([^\n]*\)\r?\n)/i, `$1\n${CMAKE_16K_SNIPPET}`);
};

export const ensureCmake16kFile = async (filePath: string): Promise<boolean> => {
  const original = await readFile(filePath, "utf8");
  const patched = ensureCmake16kContent(original);
  if (patched === original) return false;
  await writeFile(filePath, patched, "utf8");
  return true;
};
