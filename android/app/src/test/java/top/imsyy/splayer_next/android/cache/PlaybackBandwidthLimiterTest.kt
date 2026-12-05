package top.imsyy.splayer_next.android.cache

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackBandwidthLimiterTest {
  /** 可控时钟：手动推进，休眠记录时长但立即返回。 */
  private class FakeClock {
    var now = 0L
    val sleeps = mutableListOf<Long>()

    /** 休眠时的回调，用于模拟「等待结束后状态变化」。 */
    var onSleep: ((Long) -> Unit)? = null

    fun advance(ms: Long) {
      now += ms
    }
  }

  private fun withFakeClock(block: (FakeClock) -> Unit) {
    val fake = FakeClock()
    PlaybackBandwidthLimiter.setTimingForTest(
      clock = { fake.now },
      sleeper = { ms ->
        fake.sleeps += ms
        fake.onSleep?.invoke(ms)
        fake.advance(ms)
      },
    )
    try {
      block(fake)
    } finally {
      PlaybackBandwidthLimiter.setPlaybackBuffering(false)
      PlaybackBandwidthLimiter.setTimingForTest(
        clock = { android.os.SystemClock.elapsedRealtime() },
        sleeper = { ms -> Thread.sleep(ms) },
      )
    }
  }

  @Test
  fun allowsBytesWithinWindowQuotaWithoutSleeping() {
    withFakeClock { fake ->
      PlaybackBandwidthLimiter.acquire(64 * 1024)
      PlaybackBandwidthLimiter.acquire(64 * 1024)
      assertTrue("窗口内不应休眠", fake.sleeps.isEmpty())
    }
  }

  @Test
  fun throttlesWhenWindowQuotaExhausted() {
    withFakeClock { fake ->
      PlaybackBandwidthLimiter.acquire(200 * 1024)
      PlaybackBandwidthLimiter.acquire(100 * 1024)
      assertEquals("超出配额应休眠到下一个窗口", 1, fake.sleeps.size)
      assertTrue("休眠时长应接近一个窗口", fake.sleeps[0] > 0)
    }
  }

  @Test
  fun resetsQuotaAfterWindowElapsed() {
    withFakeClock { fake ->
      PlaybackBandwidthLimiter.acquire(200 * 1024)
      fake.advance(PlaybackBandwidthLimiter.WINDOW_MS + 10)
      PlaybackBandwidthLimiter.acquire(200 * 1024)
      assertTrue("跨窗口后配额应重置", fake.sleeps.isEmpty())
    }
  }

  @Test
  fun ignoresNonPositiveBytes() {
    withFakeClock { fake ->
      PlaybackBandwidthLimiter.acquire(0)
      PlaybackBandwidthLimiter.acquire(-1)
      assertTrue("非正字节数不应触发限速", fake.sleeps.isEmpty())
    }
  }

  @Test
  fun pausesBackgroundDownloadWhilePlaybackIsBuffering() {
    withFakeClock { fake ->
      PlaybackBandwidthLimiter.setPlaybackBuffering(true)
      // 模拟：缓冲期让路等待，第一次休眠后缓冲结束
      fake.onSleep = { PlaybackBandwidthLimiter.setPlaybackBuffering(false) }
      PlaybackBandwidthLimiter.acquire(1024)
      assertTrue("缓冲期应先让路等待", fake.sleeps.isNotEmpty())
    }
  }

  @Test
  fun resumesBackgroundDownloadAfterBufferingEnds() {
    withFakeClock { fake ->
      PlaybackBandwidthLimiter.setPlaybackBuffering(false)
      PlaybackBandwidthLimiter.acquire(64 * 1024)
      PlaybackBandwidthLimiter.acquire(64 * 1024)
      assertTrue("非缓冲期不应因让路而休眠", fake.sleeps.isEmpty())
    }
  }
}
