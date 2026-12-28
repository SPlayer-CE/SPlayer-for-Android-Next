package top.imsyy.splayer_next.android.playback

import android.content.ContextWrapper
import androidx.media3.common.C
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.source.LoadEventInfo
import androidx.media3.exoplayer.source.MediaLoadData
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import fi.iki.elonen.NanoHTTPD
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 仅连接测试进程内的本地 HTTP 服务，验证失效直链刷新、降级与插件兜底行为。 */
class PlaybackUrlRecoveryTest {
  private val resolver = PlaybackUrlResolver(ContextWrapper(null))
  private lateinit var server: NanoHTTPD
  private val requests = CopyOnWriteArrayList<String>()
  private val download = "/song/download/url/v1"
  private val playback = "/song/url/v1"
  private val expired = "https://audio.example/expired"
  private val fresh = "https://audio.example/fresh"

  @After
  fun close() {
    if (::server.isInitialized) server.stop()
  }

  private fun startServer(
    level: String = "exhigh",
    downloadUrl: String? = null,
    playUrlByLevel: Map<String, String?> = emptyMap(),
    pluginUrl: String? = null,
  ) {
    server =
      object : NanoHTTPD("127.0.0.1", 0) {
        override fun serve(session: IHTTPSession): Response {
          val path = session.uri
          val reqLevel = session.parameters["level"]?.firstOrNull() ?: ""
          requests.add(if (path == playback) "$path:$reqLevel" else path)
          if (path == "/api/plugins/resolveUrl") {
            session.parseBody(mutableMapOf())
            return newFixedLengthResponse("""{"url":"$pluginUrl"}""")
          }
          val url = if (path == download) downloadUrl else playUrlByLevel[reqLevel]
          val data = if (path == download) """{"url":"$url"}""" else """[{"url":"$url"}]"""
          val status = if (url == null) Response.Status.SERVICE_UNAVAILABLE else Response.Status.OK
          return newFixedLengthResponse(status, "application/json", """{"data":$data}""")
        }
      }
    server.start()
    val plugins = if (pluginUrl == null) emptyMap() else mapOf("wy" to listOf("test"))
    resolver.updateContext("http://127.0.0.1:${server.listeningPort}", "", level, "hq", false, false, false, plugins)
  }

  @Test
  fun `transient failures do not issue a second playback request`() {
    startServer()
    assertNull(resolver.refreshExpiredUrl(42L, expired))
    val track =
      PlaybackQueue.Track().apply {
        songId = 42L
        source = "netease"
      }
    assertNull(resolver.resolveTrack(track, expiredUrl = expired))
    assertEquals(listOf(download, "$playback:exhigh"), requests)
  }

  @Test
  fun `fresh download stops the chain`() {
    startServer(downloadUrl = fresh)
    assertEquals(fresh, resolver.refreshExpiredUrl(42L, expired))
    assertEquals(listOf(download), requests)
  }

  @Test
  fun `stale download falls back to playback once`() {
    startServer(downloadUrl = expired, playUrlByLevel = mapOf("exhigh" to fresh))
    assertEquals(fresh, resolver.refreshExpiredUrl(42L, expired))
    assertEquals(listOf(download, "$playback:exhigh"), requests)
  }

  @Test
  fun `stale playback url continues quality downgrade`() {
    startServer(
      level = "lossless",
      downloadUrl = expired,
      playUrlByLevel = mapOf("lossless" to expired, "exhigh" to fresh),
    )
    assertEquals(fresh, resolver.refreshExpiredUrl(42L, expired))
    assertEquals(listOf(download, "$playback:lossless", "$playback:exhigh"), requests)
  }

  @Test
  fun `identical expired links are rejected without negative caching`() {
    startServer(downloadUrl = expired, playUrlByLevel = mapOf("exhigh" to expired))
    assertNull(resolver.refreshExpiredUrl(42L, expired))
    assertEquals(listOf(download, "$playback:exhigh"), requests)
    assertEquals(expired, resolver.resolveSync(42L))
    assertEquals(listOf(download, "$playback:exhigh", "$playback:exhigh"), requests)
  }

  @Test
  fun `plugin cannot replay the same expired link`() {
    startServer(pluginUrl = expired)
    val track =
      PlaybackQueue.Track().apply {
        songId = 42L
        source = "netease"
        sourceId = "42"
        url = expired
      }
    assertNull(resolver.resolveTrack(track, expiredUrl = expired))
    assertEquals(listOf("/api/plugins/resolveUrl"), requests)
  }

  @Test
  fun `plugin may supply a different link without another official request`() {
    startServer(pluginUrl = fresh)
    val track =
      PlaybackQueue.Track().apply {
        songId = 42L
        source = "netease"
        sourceId = "42"
        url = expired
      }
    assertEquals(fresh, resolver.resolveTrack(track, expiredUrl = expired))
    assertEquals(listOf("/api/plugins/resolveUrl"), requests)
  }

  private fun loadErrorInfo(exception: IOException): LoadErrorHandlingPolicy.LoadErrorInfo {
    // 本地 JVM 单测中 android.net.Uri 为空 stub，通过构造器传入 null LoadEventInfo 即可测试重试策略
    val ctor =
      LoadErrorHandlingPolicy.LoadErrorInfo::class.java.getDeclaredConstructor(
        LoadEventInfo::class.java,
        MediaLoadData::class.java,
        IOException::class.java,
        Int::class.javaPrimitiveType,
      )
    return ctor.newInstance(null, MediaLoadData(C.DATA_TYPE_MEDIA), exception, 1)
  }

  private fun httpCodeError(code: Int): HttpDataSource.InvalidResponseCodeException {
    val ctor =
      HttpDataSource.InvalidResponseCodeException::class.java.getDeclaredConstructor(
        Int::class.javaPrimitiveType,
        String::class.java,
        IOException::class.java,
        Map::class.java,
        DataSpec::class.java,
        ByteArray::class.java,
      )
    return ctor.newInstance(code, null, null, emptyMap<String, List<String>>(), null, ByteArray(0))
  }

  @Test
  fun `expired http status fails fast without media3 backoff retries`() {
    val policy = PlaybackManager.createLoadErrorHandlingPolicy()
    for (code in listOf(401, 403, 410)) {
      val direct = httpCodeError(code)
      assertEquals(code, PlaybackManager.extractUrlExpireResponseCode(direct))
      assertEquals(C.TIME_UNSET, policy.getRetryDelayMsFor(loadErrorInfo(direct)))
      val wrapped = IOException("wrapped", direct)
      assertEquals(code, PlaybackManager.extractUrlExpireResponseCode(wrapped))
      assertEquals(C.TIME_UNSET, policy.getRetryDelayMsFor(loadErrorInfo(wrapped)))
    }
  }

  @Test
  fun `non-expiry http and io errors keep default media3 retry delay`() {
    val policy = PlaybackManager.createLoadErrorHandlingPolicy()
    for (error in listOf(httpCodeError(404), httpCodeError(500), httpCodeError(503), SocketTimeoutException("timeout"))) {
      assertNull(PlaybackManager.extractUrlExpireResponseCode(error))
      val delay = policy.getRetryDelayMsFor(loadErrorInfo(error))
      assertTrue("expected retryable delay for $error, got $delay", delay != C.TIME_UNSET && delay >= 0L)
    }
  }
}
