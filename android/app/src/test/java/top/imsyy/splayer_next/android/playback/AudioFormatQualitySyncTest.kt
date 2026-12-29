package top.imsyy.splayer_next.android.playback

import android.content.Context
import android.content.ContextWrapper
import android.content.res.AssetFileDescriptor
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 音质同步与队列 URL 失效相关纯 JVM 单测：
 * - Media3 解码格式到 DecodedAudioQuality 的映射（Hi-Res / Lossless / HQ / LQ / AAC / OGG）
 * - 切音质后队列清空非本地曲目 URL 与档位标记，且本地曲目不受影响
 * - PlaybackUrlResolver 上下文变更后返回 invalidated=true 并更新当前档位
 */
class AudioFormatQualitySyncTest {
  private fun dummyContext(): Context = ContextWrapper(null)

  @Test
  fun mapsHiResFlacAndLosslessAndMp3FormatsAccurately() {
    val hiRes =
      AudioFormatQualityMapper.fromRaw(
        mimeType = MimeTypes.AUDIO_FLAC,
        sampleRate = 96_000,
        pcmEncoding = C.ENCODING_PCM_24BIT,
        channelCount = 2,
        bitRate = 0,
      )
    assertNotNull(hiRes)
    assertEquals("flac", hiRes!!.codec)
    assertEquals(96_000, hiRes.sampleRate)
    assertEquals(24, hiRes.bitsPerSample)
    assertEquals(0, hiRes.bitRate)
    assertEquals(2, hiRes.channels)

    val lossless =
      AudioFormatQualityMapper.fromRaw(
        mimeType = MimeTypes.AUDIO_FLAC,
        sampleRate = 44_100,
        pcmEncoding = C.ENCODING_PCM_16BIT,
        channelCount = 2,
        bitRate = AudioFormatQualityMapper.estimateBitRate(30_000_000L, 240_000L),
      )
    assertNotNull(lossless)
    assertEquals("flac", lossless!!.codec)
    assertEquals(16, lossless.bitsPerSample)
    assertEquals(1_000_000, lossless.bitRate)

    val hqMp3 =
      AudioFormatQualityMapper.fromRaw(
        mimeType = MimeTypes.AUDIO_MPEG,
        sampleRate = 48_000,
        pcmEncoding = C.ENCODING_INVALID,
        channelCount = 2,
        bitRate = 320_000,
      )
    assertNotNull(hqMp3)
    assertEquals("mp3", hqMp3!!.codec)
    assertEquals(48_000, hqMp3.sampleRate)
    assertEquals(0, hqMp3.bitsPerSample)
    assertEquals(320_000, hqMp3.bitRate)

    val aac =
      AudioFormatQualityMapper.fromRaw(
        mimeType = MimeTypes.AUDIO_AAC,
        sampleRate = 44_100,
        pcmEncoding = C.ENCODING_INVALID,
        channelCount = 2,
        bitRate = 192_000,
      )
    assertEquals("aac", aac?.codec)

    val unknown =
      AudioFormatQualityMapper.fromRaw(
        mimeType = null,
        sampleRate = -1,
        pcmEncoding = C.ENCODING_INVALID,
        channelCount = -1,
        bitRate = -1,
      )
    assertNull(unknown)
  }

  @Test
  fun mapsExtendedLosslessMimeTypes() {
    val xFlac =
      AudioFormatQualityMapper.fromRaw(
        mimeType = "audio/x-flac",
        sampleRate = 44_100,
        pcmEncoding = C.ENCODING_PCM_16BIT,
        channelCount = 2,
        bitRate = 900_000,
      )
    assertEquals("flac", xFlac?.codec)

    val xAlac =
      AudioFormatQualityMapper.fromRaw(
        mimeType = "audio/x-alac",
        sampleRate = 44_100,
        pcmEncoding = C.ENCODING_PCM_16BIT,
        channelCount = 2,
        bitRate = 900_000,
      )
    assertEquals("alac", xAlac?.codec)

    val xAiff =
      AudioFormatQualityMapper.fromRaw(
        mimeType = "audio/x-aiff",
        sampleRate = 48_000,
        pcmEncoding = C.ENCODING_PCM_24BIT,
        channelCount = 2,
        bitRate = 2_304_000,
      )
    assertEquals("aiff", xAiff?.codec)
  }

  @Test
  fun clearResolvedUrlsClearsOnlineTracksButPreservesLocalAndStreamingTracks() {
    val queue = PlaybackQueue()
    val ncm =
      PlaybackQueue.Track().apply {
        songId = 3394536752L
        source = "netease"
        sourceId = "3394536752"
        url = "https://cdn.example/old.mp3"
        resolvedSongLevelRaw = "hq"
        playListIndex = 0
      }
    val qm =
      PlaybackQueue.Track().apply {
        source = "qqmusic"
        sourceId = "001234"
        url = "https://qm.example/old.mp3"
        resolvedSongLevelRaw = "hq"
        playListIndex = 1
      }
    val local =
      PlaybackQueue.Track().apply {
        source = "local"
        sourceId = "local:/music/a.flac"
        path = "/music/a.flac"
        url = "/music/a.flac"
        playListIndex = 2
      }
    val streaming =
      PlaybackQueue.Track().apply {
        source = "streaming"
        sourceId = "subsonic:99"
        serverId = "srv1"
        originalId = "99"
        url = "https://nas.example/rest/stream?id=99"
        playListIndex = 3
      }
    queue.replace(listOf(ncm, qm, local, streaming), 0, PlaybackQueue.RepeatMode.ALL, false)

    queue.clearResolvedUrls()

    assertNull(queue.trackAt(0)?.url)
    assertNull(queue.trackAt(0)?.resolvedSongLevelRaw)
    assertNull(queue.trackAt(1)?.url)
    assertNull(queue.trackAt(1)?.resolvedSongLevelRaw)
    assertEquals("/music/a.flac", queue.trackAt(2)?.url)
    assertEquals("https://nas.example/rest/stream?id=99", queue.trackAt(3)?.url)
  }

  @Test
  fun updateContextReturnsInvalidatedOnlyWhenContextChangesOrForced() {
    val resolver = PlaybackUrlResolver(dummyContext())
    assertTrue(
      resolver.updateContext(
        baseUrl = "http://127.0.0.1:13962",
        cookieValue = "",
        level = "exhigh",
        rawLevel = "hq",
        disableAiAudioState = false,
        playSongDemoState = false,
        songCacheEnabledState = true,
        pluginSourcesState = emptyMap(),
        force = false,
      ),
    )
    assertEquals("hq", resolver.currentSongLevelRaw())

    assertFalse(
      resolver.updateContext(
        baseUrl = "http://127.0.0.1:13962",
        cookieValue = "",
        level = "exhigh",
        rawLevel = "hq",
        disableAiAudioState = false,
        playSongDemoState = false,
        songCacheEnabledState = true,
        pluginSourcesState = emptyMap(),
        force = false,
      ),
    )

    assertTrue(
      resolver.updateContext(
        baseUrl = "http://127.0.0.1:13962",
        cookieValue = "",
        level = "lossless",
        rawLevel = "lossless",
        disableAiAudioState = false,
        playSongDemoState = false,
        songCacheEnabledState = true,
        pluginSourcesState = emptyMap(),
        force = false,
      ),
    )
    assertEquals("lossless", resolver.currentSongLevelRaw())
  }

  @Test
  fun resolvePlayIndexTargetPreservesAdvancedPersonalFmCursorOnReload() {
    val queue = PlaybackQueue()
    val fmTracks =
      listOf(101L, 102L, 103L).map { id ->
        PlaybackQueue.Track().apply {
          songId = id
          source = "netease"
          sourceId = id.toString()
          playListIndex = -1
        }
      }
    // 1. 新 FM 队列初始化：currentIndex=0，请求 index=0 命中第 0 首
    queue.replace(fmTracks, 0, PlaybackQueue.RepeatMode.OFF, true)
    assertEquals(0, PlaybackManager.resolvePlayIndexTarget(queue, personalFmMode = true, requestedIndex = 0))

    // 2. FM 切歌推进到第 2 首后换音质重载（前端传 index=0）：必须保留当前游标 2，不回跳第 0 首
    queue.advanceRaw(false)
    queue.advanceRaw(false)
    assertEquals(2, queue.getCurrentIndex())
    assertEquals(2, PlaybackManager.resolvePlayIndexTarget(queue, personalFmMode = true, requestedIndex = 0))

    // 3. FM 显式请求非 0 索引时尊重请求值
    assertEquals(1, PlaybackManager.resolvePlayIndexTarget(queue, personalFmMode = true, requestedIndex = 1))

    // 4. 非 FM 队列按原请求索引执行
    assertEquals(0, PlaybackManager.resolvePlayIndexTarget(queue, personalFmMode = false, requestedIndex = 0))

    // 5. FM 游标尚未锚定（-1）时回退到 0
    queue.replace(fmTracks, -1, PlaybackQueue.RepeatMode.OFF, true)
    assertEquals(0, PlaybackManager.resolvePlayIndexTarget(queue, personalFmMode = true, requestedIndex = 0))
  }

  @Test
  fun shouldAcceptAudioInputFormatRejectsNullPeriodWindowAndGenerationMismatches() {
    val periodA = Any()
    val periodB = Any()

    fun check(
      eventPeriod: Any? = periodA,
      currentPeriod: Any? = periodA,
      windowMatches: Boolean = true,
      eventTag: Any? = 5L,
      currentTag: Any? = 5L,
      gen: Long = 5L,
    ): Boolean =
      PlaybackManager.shouldAcceptAudioInputFormat(
        PlaybackManager.AudioInputFormatGuard(eventPeriod, currentPeriod, windowMatches, eventTag, currentTag),
        currentPlaybackGeneration = gen,
      )

    // 合法事件：全部匹配当前播放代际
    assertTrue(check())
    // 拒绝 mediaPeriodId == null
    assertFalse(check(eventPeriod = null, currentPeriod = null))
    // 拒绝旧媒体周期回调
    assertFalse(check(eventPeriod = periodA, currentPeriod = periodB))
    // 拒绝窗口索引不匹配（预加载窗口）
    assertFalse(check(windowMatches = false))
    // 拒绝上一首或预载媒体项的 tag 串台以及未初始化代际
    assertFalse(check(eventTag = 4L, currentTag = 5L))
    assertFalse(check(eventTag = 5L, currentTag = 4L))
    assertFalse(check(eventTag = 0L, currentTag = 0L, gen = 0L))
  }

  @Test
  fun resolveContentLengthReadsAssetFileDescriptorAndRejectsUnknownLength() {
    var closedCount = 0

    fun fakeAfd(reportedLength: Long): AssetFileDescriptor =
      object : AssetFileDescriptor(null, 0L, reportedLength) {
        override fun getLength(): Long = reportedLength

        override fun close() {
          closedCount++
        }
      }

    val validLength = PlaybackManager.resolveContentLength { fakeAfd(30_000_000L) }
    assertEquals(30_000_000L, validLength)
    assertEquals(1_000_000, AudioFormatQualityMapper.estimateBitRate(validLength, 240_000L))

    assertEquals(-1L, PlaybackManager.resolveContentLength { fakeAfd(AssetFileDescriptor.UNKNOWN_LENGTH) })
    assertEquals(-1L, PlaybackManager.resolveContentLength { fakeAfd(0L) })
    assertEquals(-1L, PlaybackManager.resolveContentLength { null })
    assertEquals(-1L, PlaybackManager.resolveContentLength { throw SecurityException("denied") })
    assertEquals(3, closedCount)
  }

  @Test
  fun findTrackIndexForInterruptedResolveHandlesDirectShiftedAndRemovedTargets() {
    val queue = PlaybackQueue()
    val a =
      PlaybackQueue.Track().apply {
        source = "netease"
        sourceId = "10"
        songId = 10L
      }
    val b =
      PlaybackQueue.Track().apply {
        source = "qqmusic"
        sourceId = "mid_b"
      }
    val c =
      PlaybackQueue.Track().apply {
        source = "kugou"
        sourceId = "hash_c"
      }
    queue.replace(listOf(a, b, c), 1, PlaybackQueue.RepeatMode.ALL, false)

    // 原索引仍匹配同一曲目
    assertEquals(1, PlaybackManager.findTrackIndexForInterruptedResolve(queue, 1, "qqmusic:mid_b"))
    // 队列重排后原索引已是不同曲目，但仍能按 trackKey 重定位到新索引
    queue.replace(listOf(c, a, b), 0, PlaybackQueue.RepeatMode.ALL, false)
    assertEquals(2, PlaybackManager.findTrackIndexForInterruptedResolve(queue, 1, "qqmusic:mid_b"))
    // 队列已移除该曲目，返回 -1 触发明确错误收口
    queue.replace(listOf(c, a), 0, PlaybackQueue.RepeatMode.ALL, false)
    assertEquals(-1, PlaybackManager.findTrackIndexForInterruptedResolve(queue, 1, "qqmusic:mid_b"))
  }
}
