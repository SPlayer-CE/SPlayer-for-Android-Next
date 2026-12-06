import type { UpdateEvent } from "@shared/types/update";
import { ensureAppVersion } from "@/services/appVersion";
import { isNewerVersion } from "@/utils/version";

/** 官方 Releases 页面：Android 端下载 APK 的入口 */
export const ANDROID_RELEASES_URL =
  "https://github.com/SPlayer-CE/SPlayer-for-Android-Next/releases/latest";

const RELEASES_LATEST_API =
  "https://api.github.com/repos/SPlayer-CE/SPlayer-for-Android-Next/releases/latest";

/** 启动自动检查的最小间隔，避免每次启动都打 GitHub（未鉴权接口有频率限制） */
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const LAST_CHECK_KEY = "androidUpdate.lastCheckAt";

/**
 * 检查 GitHub 最新正式版本。
 *
 * @param manual 是否手动触发（手动时忽略自动检查节流）
 * @param emit 事件回调，与桌面端更新事件格式一致
 */
export const checkAndroidUpdate = async (
  manual: boolean,
  emit: (event: UpdateEvent) => void,
): Promise<void> => {
  if (!manual) {
    const lastCheckAt = Number(localStorage.getItem(LAST_CHECK_KEY) ?? 0);
    if (Date.now() - lastCheckAt < AUTO_CHECK_INTERVAL_MS) return;
  }
  localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));

  emit({ type: "checking" });
  try {
    const response = await fetch(RELEASES_LATEST_API, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const release = (await response.json()) as {
      tag_name?: string;
      body?: string;
      published_at?: string;
      assets?: { name: string; size: number }[];
    };
    const remoteVersion = String(release.tag_name ?? "").replace(/^v/i, "");
    const localVersion = await ensureAppVersion();

    if (!remoteVersion || !isNewerVersion(remoteVersion, localVersion)) {
      emit({ type: "notAvailable", manual });
      return;
    }

    // 各 ABI 的 APK 体积接近，取第一个用于展示下载大小
    const apkAsset = (release.assets ?? []).find((item) => item.name.endsWith(".apk"));
    emit({
      type: "available",
      manual,
      canInstall: false,
      meta: {
        version: remoteVersion,
        releaseNotes: release.body ?? "",
        releaseDate: release.published_at ?? "",
        size: apkAsset?.size ?? 0,
      },
    });
  } catch (error) {
    console.warn("[androidUpdate] check failed", error);
    emit({ type: "error", message: String(error), manual });
  }
};
