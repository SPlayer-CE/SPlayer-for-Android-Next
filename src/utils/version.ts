/** 版本号转数值数组，兼容 v1.1.2 / 1.1.2-beta.1 */
const parseVersion = (version: string): number[] =>
  version
    .replace(/^v/i, "")
    .split(/[.+-]/)
    .map((part) => Number.parseInt(part, 10) || 0);

/**
 * 判断远端版本是否比本地新，逐段数值比较。
 *
 * @param remote 远端版本号（可带 v 前缀）
 * @param local 本地版本号（可带 v 前缀）
 */
export const isNewerVersion = (remote: string, local: string): boolean => {
  const remoteParts = parseVersion(remote);
  const localParts = parseVersion(local);
  const length = Math.max(remoteParts.length, localParts.length);
  for (let i = 0; i < length; i++) {
    const a = remoteParts[i] ?? 0;
    const b = localParts[i] ?? 0;
    if (a !== b) return a > b;
  }
  return false;
};
