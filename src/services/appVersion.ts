import { ref } from "vue";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { APP_VERSION } from "@/utils/config";

/**
 * 当前应用版本号。
 *
 * Android 上构建注入的是桌面版 package.json 版本，与 APK 的 versionName 不同源；
 * 更新比对与界面展示都必须以 APK 版本为准。
 */
export const appVersion = ref(APP_VERSION);

let initialized = false;

/**
 * 读取原生 APK 版本号并写入 {@link appVersion}（仅 Android 生效，幂等）。
 * @returns 当前应用版本号
 */
export const ensureAppVersion = async (): Promise<string> => {
  if (initialized) return appVersion.value;
  initialized = true;
  if (Capacitor.getPlatform() !== "android") return appVersion.value;
  try {
    const info = await CapacitorApp.getInfo();
    if (info.version) appVersion.value = info.version;
  } catch (error) {
    console.warn("[appVersion] read native version failed", error);
  }
  return appVersion.value;
};
