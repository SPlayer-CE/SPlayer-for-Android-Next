/**
 * 页面可见期间持有屏幕 Wake Lock，用于歌词页防止自动息屏。
 *
 * 浏览器在页面隐藏（切后台/锁屏）时会强制释放锁，因此回到前台必须重新申请；
 * 不支持该 API 的环境（部分 WebView）静默降级，不影响播放。
 */
export function useScreenWakeLock(active: Ref<boolean>): void {
  const visibility = useDocumentVisibility();
  let sentinel: WakeLockSentinel | null = null;
  let requesting = false;

  const release = (): void => {
    const current = sentinel;
    sentinel = null;
    current?.release().catch(() => {});
  };

  const acquire = async (): Promise<void> => {
    if (sentinel || requesting || !active.value || visibility.value !== "visible") return;
    if (!navigator.wakeLock?.request) return;

    requesting = true;
    try {
      const lock = await navigator.wakeLock.request("screen");
      // 申请期间条件已失效（离开歌词页或页面隐藏），立即归还
      if (!active.value || visibility.value !== "visible") {
        lock.release().catch(() => {});
        return;
      }
      sentinel = lock;
      lock.addEventListener("release", () => {
        if (sentinel === lock) sentinel = null;
      });
    } catch {
      // 系统拒绝或不支持时静默降级
    } finally {
      requesting = false;
    }
  };

  watch(
    [active, visibility],
    ([isActive, state]) => {
      if (isActive && state === "visible") void acquire();
      else release();
    },
    { immediate: true },
  );

  onBeforeUnmount(release);
}
