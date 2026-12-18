/**
 * 页面可见期间持有屏幕 Wake Lock，用于歌词页防止自动息屏。
 *
 * 浏览器在页面隐藏（切后台/锁屏）时会强制释放锁，因此回到前台必须重新申请；
 * 不支持该 API 的环境（部分 WebView）静默降级，不影响播放。
 */
export function useScreenWakeLock(active: Ref<boolean>): void {
  const visibility = useDocumentVisibility();
  let sentinel: WakeLockSentinel | null = null;
  /** 递增的申请编号，用于识别已被 release 作废的挂起请求 */
  let nextRequestId = 0;
  /** 当前挂起中的申请编号；release 置 0 使挂起请求 resolve 后自动归还 */
  let pendingRequestId = 0;
  let disposed = false;

  const release = (): void => {
    pendingRequestId = 0;
    const current = sentinel;
    sentinel = null;
    current?.release().catch(() => {});
  };

  const acquire = async (): Promise<void> => {
    if (disposed || sentinel || pendingRequestId !== 0) return;
    if (!active.value || visibility.value !== "visible") return;
    if (!navigator.wakeLock?.request) return;

    const requestId = ++nextRequestId;
    pendingRequestId = requestId;
    try {
      const lock = await navigator.wakeLock.request("screen");
      // 申请期间条件已失效（离开歌词页、页面隐藏或组件卸载），立即归还
      if (
        disposed ||
        pendingRequestId !== requestId ||
        !active.value ||
        visibility.value !== "visible"
      ) {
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
      if (pendingRequestId === requestId) pendingRequestId = 0;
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

  onBeforeUnmount(() => {
    disposed = true;
    release();
  });
}
