package top.imsyy.splayer_next.android.cache

import android.os.SystemClock

/**
 * 播放后台下载限速器。
 *
 * 背景：歌曲缓存 / 整曲预取会另开一条 HTTP 连接与播放流并行拉流，
 * 弱网下两条连接抢同一出口带宽，播放流缓冲被抽干，表现为「歌放到一半卡住」。
 * 这里给所有后台下载套上统一的速率上限，保证播放流始终有足够带宽。
 *
 * 限速按「每窗口最多放行 N 字节」实现：窗口配额用尽即休眠到下一个窗口，
 * 简单且不依赖线程调度精度，对下载总耗时的影响可以忽略。
 */
object PlaybackBandwidthLimiter {
  /** 限速窗口（毫秒）。 */
  const val WINDOW_MS = 1000L

  /**
   * 每秒放行的字节上限。
   *
   * 取值需兼顾两侧：高于常见窄带音源的实际码率（无损约 1Mbps ≈ 125KB/s），
   * 保证后台下载不会成为播放流的瓶颈；又远低于家宽带宽，下载不至于无意义地慢。
   */
  const val BYTES_PER_WINDOW = 256 * 1024L

  /** 上次窗口起点（毫秒，单调时钟）。 */
  private var windowStartAt = 0L

  /** 当前窗口已放行字节数。 */
  private var bytesInWindow = 0L

  /**
   * 播放流是否正在缓冲。
   *
   * 缓冲期是带宽最紧张的时刻，此时后台下载必须完全让路：
   * 哪怕限速后的后台流量也可能把播放流刚攒下的缓冲抽干。
   */
  @Volatile
  private var playbackBuffering = false

  /**
   * 通知播放流进入/离开缓冲态。
   *
   * @param buffering true 表示播放流正在缓冲，后台下载应暂停
   */
  fun setPlaybackBuffering(buffering: Boolean) {
    playbackBuffering = buffering
  }

  /** 当前单调时钟（毫秒），抽出便于测试替换。 */
  private var clock: () -> Long = { SystemClock.elapsedRealtime() }

  /** 休眠等待，抽出便于测试替换。 */
  private var sleeper: (Long) -> Unit = { ms -> Thread.sleep(ms) }

  private fun now(): Long = clock()

  /**
   * 申请放行指定字节数；超出当前窗口配额时阻塞等待下一个窗口。
   *
   * @param bytes 本次待写入的字节数
   */
  @Synchronized
  fun acquire(bytes: Int) {
    if (bytes <= 0) return
    // 播放流缓冲期：完全让路，直到缓冲结束
    while (playbackBuffering) {
      sleep(WINDOW_MS)
    }
    val current = now()
    if (current - windowStartAt >= WINDOW_MS) {
      windowStartAt = current
      bytesInWindow = 0L
    }
    bytesInWindow += bytes
    if (bytesInWindow <= BYTES_PER_WINDOW) return
    // 本窗口配额用尽：休眠到下一个窗口起点
    val sleepMs = WINDOW_MS - (now() - windowStartAt)
    if (sleepMs > 0) sleep(sleepMs)
    windowStartAt = now()
    bytesInWindow = 0L
  }

  private fun sleep(ms: Long) {
    try {
      sleeper(ms)
    } catch (e: InterruptedException) {
      Thread.currentThread().interrupt()
    }
  }

  /** 重置限速状态（仅供测试使用）。 */
  internal fun resetForTest() {
    windowStartAt = now()
    bytesInWindow = 0L
  }

  /** 替换时钟与休眠实现（仅供测试使用）。 */
  internal fun setTimingForTest(
    clock: () -> Long,
    sleeper: (Long) -> Unit,
  ) {
    this.clock = clock
    this.sleeper = sleeper
    resetForTest()
  }
}
