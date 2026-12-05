import { ScreenOrientation } from "@capacitor/screen-orientation";
import { isAndroidNative } from "@/services/bridge";

/**
 * Android 物理手机方向锁封装。
 * 仅在真实 Capacitor Android 容器内生效，浏览器预览时为空操作。
 */
export const useOrientationLock = () => {
  /**
   * 锁定竖屏。
   *
   * 退出沉浸式横屏时用：此时手机物理上仍横握，若直接交还重力感应，
   * 屏幕会立刻跟着重力转回横屏，退出操作等于没做。
   */
  const lockPortrait = async (): Promise<void> => {
    if (!isAndroidNative) return;
    try {
      await ScreenOrientation.lock({ orientation: "portrait" });
    } catch {
      // 部分设备或系统版本不支持方向锁，忽略错误
    }
  };

  /**
   * 释放方向锁，交还系统重力感应。
   *
   * 必须在锁定竖屏完成后调用：否则 Activity 一直停留在锁定方向，
   * 物理旋转既切不动屏幕也切不动 WebView 视口，布局永远停在竖屏态。
   */
  const unlock = async (): Promise<void> => {
    if (!isAndroidNative) return;
    try {
      await ScreenOrientation.unlock();
    } catch {
      // 忽略
    }
  };

  return { lockPortrait, unlock };
};
