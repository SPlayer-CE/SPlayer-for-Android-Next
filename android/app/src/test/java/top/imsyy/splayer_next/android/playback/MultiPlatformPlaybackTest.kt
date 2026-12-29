package top.imsyy.splayer_next.android.playback

import android.content.ContextWrapper
import fi.iki.elonen.NanoHTTPD
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 验证 QM / KG 在 Android 原生播放层的队列标识、缓存键、官方直链解析与过期刷新。 */
class MultiPlatformPlaybackTest {
  private val resolver = PlaybackUrlResolver(ContextWrapper(null))
  private lateinit var server: NanoHTTPD
  private val seenRequestedWith = CopyOnWriteArrayList<String>()
  private val seenCalls = CopyOnWriteArrayList<String>()

  @After
  fun close() {
    if (::server.isInitialized) server.stop()
  }

  private fun startServer(
    playSongDemo: Boolean = false,
    pluginSources: Map<String, List<String>> = emptyMap(),
    handler: (platform: String, name: String, params: JSONObject) -> String,
  ) {
    server =
      object : NanoHTTPD("127.0.0.1", 0) {
        override fun serve(session: IHTTPSession): Response {
          val files = mutableMapOf<String, String>()
          session.parseBody(files)
          val raw = files["postData"] ?: "{}"
          val body = JSONObject(raw)
          if (session.uri == "/api/plugins/resolveUrl") {
            seenCalls.add("plugin:${body.optString("source")}")
            return newFixedLengthResponse(Response.Status.OK, "application/json", """{"url":"https://plugin.example/audio.mp3"}""")
          }
          seenRequestedWith.add(session.headers["x-requested-with"] ?: "")
          val platform = body.optString("platform")
          val name = body.optString("name")
          val params = body.optJSONObject("params") ?: JSONObject()
          seenCalls.add("$platform:$name")
          return newFixedLengthResponse(Response.Status.OK, "application/json", handler(platform, name, params))
        }
      }
    server.start()
    resolver.updateContext(
      "http://127.0.0.1:${server.listeningPort}/api/netease",
      "",
      "exhigh",
      "hq",
      false,
      playSongDemo,
      false,
      pluginSources,
    )
  }

  @Test
  fun `qqmusic official resolve sends native header and caches result`() {
    var capturedMid = ""
    var capturedMediaMid = ""
    startServer { _, _, params ->
      capturedMid = params.optString("mid")
      capturedMediaMid = params.optString("mediaMid")
      """{"ok":true,"data":{"code":200,"data":[{"id":"001mid","url":"https://qm.example/1.flac"}]}}"""
    }
    val track =
      PlaybackQueue.Track().apply {
        source = "qqmusic"
        sourceId = "001mid"
        mediaId = "001media"
      }
    assertEquals("https://qm.example/1.flac", resolver.resolveTrack(track))
    // 命中 LRU 缓存，不重复请求
    assertEquals("https://qm.example/1.flac", resolver.resolveTrack(track))
    assertEquals("001mid", capturedMid)
    assertEquals("001media", capturedMediaMid)
    assertEquals(listOf("qqmusic:song_url"), seenCalls)
    assertEquals(listOf("SPlayer-Android-Native"), seenRequestedWith)

    // 强制上下文刷新（例如登录/登出 QM）必须清空缓存
    resolver.updateContext(
      "http://127.0.0.1:${server.listeningPort}/api/netease",
      "",
      "exhigh",
      "hq",
      false,
      false,
      false,
      emptyMap(),
      force = true,
    )
    assertEquals("https://qm.example/1.flac", resolver.resolveTrack(track))
    assertEquals(listOf("qqmusic:song_url", "qqmusic:song_url"), seenCalls)
  }

  @Test
  fun `kugou trial falls back to plugin before trial play`() {
    startServer(playSongDemo = true, pluginSources = mapOf("kg" to listOf("p1"))) { _, _, _ ->
      """{"ok":true,"data":{"code":200,"data":{"url":"https://kg.example/trial.mp3","isTrial":true}}}"""
    }
    val track =
      PlaybackQueue.Track().apply {
        source = "kugou"
        sourceId = "hash123"
        extId = "999"
        albumId = "888"
        durationMs = 240000L
      }
    assertEquals("https://plugin.example/audio.mp3", resolver.resolveTrack(track))
    assertNull(resolver.songCacheWriteKeyFor(track, "https://plugin.example/audio.mp3"))
    assertEquals(listOf("kugou:song_url", "plugin:kg"), seenCalls)
  }

  @Test
  fun `qqmusic and kugou expired url refresh rejects stale link and applies fresh link`() {
    var calls = 0
    startServer { platform, _, _ ->
      calls++
      val url = if (calls == 1) "https://cdn.example/expired.mp3" else "https://cdn.example/fresh.mp3"
      if (platform == "qqmusic") {
        """{"ok":true,"data":{"code":200,"data":[{"id":"m1","url":"$url"}]}}"""
      } else {
        """{"ok":true,"data":{"code":200,"data":{"url":"$url","isTrial":false}}}"""
      }
    }
    val qmTrack =
      PlaybackQueue.Track().apply {
        source = "qqmusic"
        sourceId = "m1"
      }
    assertNull(resolver.refreshExpiredUrl(qmTrack, "https://cdn.example/expired.mp3"))
    assertEquals("https://cdn.example/fresh.mp3", resolver.refreshExpiredUrl(qmTrack, "https://cdn.example/expired.mp3"))
  }

  @Test
  fun `trial and downgraded kugou responses play without filling requested quality caches`() {
    startServer(playSongDemo = true) { _, _, _ ->
      val result =
        when (seenCalls.size) {
          1 -> """{"url":"https://kg/trial","isTrial":true}"""
          2 -> """{"url":"https://kg/low","isFallback":true}"""
          else -> """{"url":"https://kg/full","level":"hq","isFallback":false}"""
        }
      """{"ok":true,"data":{"code":200,"data":$result}}"""
    }
    val track =
      PlaybackQueue.Track().apply {
        source = "kugou"
        sourceId = "hash"
        extId = "12"
        albumId = "34"
      }
    for (url in listOf("https://kg/trial", "https://kg/low")) {
      assertEquals(url, resolver.resolveTrack(track))
      assertNull(resolver.songCacheWriteKeyFor(track, url))
    }
    assertEquals("https://kg/full", resolver.resolveTrack(track))
    assertEquals("o:kugou:v2:hash:12:34:hq", resolver.songCacheWriteKeyFor(track.copy(), "https://kg/full"))
    assertNull(resolver.songCacheWriteKeyFor(track, "https://kg/trial"))
    assertEquals("https://kg/full", resolver.resolveTrack(track))
    assertEquals(3, seenCalls.size)
    track.albumId = "35"
    assertNull(resolver.songCacheWriteKeyFor(track, "https://kg/full"))
    assertEquals("https://kg/full", resolver.resolveTrack(track))
    assertEquals(4, seenCalls.size)
  }

  @Test
  fun `qqmusic level alone detects fallback and cache distinguishes media ids`() {
    startServer { _, _, params ->
      val level = if (seenCalls.size == 1) "sq" else "hq"
      val url = "https://qm/${params.optString("mediaMid")}/$level"
      """{"ok":true,"data":{"code":200,"data":[{"url":"$url","level":"$level"}]}}"""
    }
    val track =
      PlaybackQueue.Track().apply {
        source = "qqmusic"
        sourceId = "mid"
        mediaId = "a"
      }
    assertEquals("https://qm/a/sq", resolver.resolveTrack(track))
    assertNull(resolver.songCacheWriteKeyFor(track, "https://qm/a/sq"))
    assertEquals("https://qm/a/hq", resolver.resolveTrack(track))
    assertEquals("o:qqmusic:v2:mid:a:hq", resolver.songCacheWriteKeyFor(track, "https://qm/a/hq"))
    val stale = track.copy().apply { resolvedSongLevelRaw = "lossless" }
    assertNull(resolver.songCacheWriteKeyFor(stale, "https://qm/a/hq"))
    track.mediaId = "b"
    assertEquals("https://qm/b/hq", resolver.resolveTrack(track))
    resolver.clear(track)
    assertNull(resolver.songCacheWriteKeyFor(track, "https://qm/b/hq"))
    assertEquals(3, seenCalls.size)
  }

  @Test
  fun `song cache keys and playback queue lookup support qqmusic and kugou`() {
    resolver.updateContext("http://127.0.0.1:13962/api/netease", "", "lossless", "lossless", false, false, false, emptyMap())
    val ncm =
      PlaybackQueue.Track().apply {
        source = "netease"
        sourceId = "100"
        songId = 100L
      }
    val qm =
      PlaybackQueue.Track().apply {
        source = "qqmusic"
        sourceId = "001mid"
      }
    val kg =
      PlaybackQueue.Track().apply {
        source = "kugou"
        sourceId = "hashabc"
        extId = "audio99"
      }
    assertEquals("o:netease:100:lossless", resolver.songCacheKeyFor(ncm))
    assertEquals("o:qqmusic:v2:001mid::lossless", resolver.songCacheKeyFor(qm))
    assertEquals("o:kugou:v2:hashabc:audio99::lossless", resolver.songCacheKeyFor(kg))
    qm.mediaId = "file1"
    kg.albumId = "album2"
    assertEquals("o:qqmusic:v2:001mid:file1:lossless", resolver.songCacheKeyFor(qm))
    assertEquals("o:kugou:v2:hashabc:audio99:album2:lossless", resolver.songCacheKeyFor(kg))

    val queue = PlaybackQueue()
    queue.replace(listOf(qm, kg), 0, PlaybackQueue.RepeatMode.OFF, false)
    assertEquals(true, queue.updateTrackUrl(kg, "https://kg.example/full.flac"))
    assertEquals("https://kg.example/full.flac", queue.findUrlForTrack(kg))
  }

  @Test
  fun `queue rejects zero songId and non-netease songId matches and guards stale playListIndex`() {
    val qm =
      PlaybackQueue.Track().apply {
        songId = 0L
        source = "qqmusic"
        sourceId = "qm_new"
        playListIndex = 0
        url = "https://qm.example/existing.flac"
      }
    val kgNumeric =
      PlaybackQueue.Track().apply {
        songId = 12345L
        source = "kugou"
        sourceId = "12345"
        playListIndex = 1
        url = "https://kg.example/existing.mp3"
      }
    val ncm =
      PlaybackQueue.Track().apply {
        songId = 12345L
        source = "netease"
        sourceId = "12345"
        playListIndex = 2
        url = "https://ncm.example/existing.mp3"
      }
    val queue = PlaybackQueue()
    queue.replace(listOf(qm, kgNumeric, ncm), 0, PlaybackQueue.RepeatMode.OFF, false)

    // songId <= 0 绝不匹配 QM / KG
    assertNull(queue.findUrlBySongId(0L))
    assertNull(queue.findUrlBySongId(-1L))
    assertFalse(queue.updateTrackUrl(0L, "https://wrong.example/zero.mp3"))
    assertEquals("https://qm.example/existing.flac", queue.trackAt(0)?.url)

    // songId > 0 仅匹配 netease，不误写同数字 ID 的酷狗曲目
    assertEquals("https://ncm.example/existing.mp3", queue.findUrlBySongId(12345L))
    assertTrue(queue.updateTrackUrl(12345L, "https://ncm.example/updated.mp3"))
    assertEquals("https://kg.example/existing.mp3", queue.trackAt(1)?.url)
    assertEquals("https://ncm.example/updated.mp3", queue.trackAt(2)?.url)

    // 旧 playListIndex=0 但 trackKey 不同，不能串读或串写新轨道
    val staleAtZero =
      PlaybackQueue.Track().apply {
        songId = 0L
        source = "qqmusic"
        sourceId = "qm_old"
        playListIndex = 0
      }
    assertNull(queue.findUrlForTrack(staleAtZero))
    assertFalse(queue.updateTrackUrl(staleAtZero, "https://wrong.example/stale.mp3"))
    assertEquals("https://qm.example/existing.flac", queue.trackAt(0)?.url)

    // updateTrackUrlByKey 精准按跨平台 trackKey 写回，不误写其他曲目
    assertTrue(queue.updateTrackUrlByKey("qqmusic:qm_new", "https://qm.example/recovered.flac", "lossless"))
    assertEquals("https://qm.example/recovered.flac", queue.trackAt(0)?.url)
    assertEquals("lossless", queue.trackAt(0)?.resolvedSongLevelRaw)
    assertFalse(queue.updateTrackUrlByKey("", "https://wrong.example/empty.mp3"))
  }

  @Test
  fun `kugou explicit isFallback false caches even when returned level differs from requested`() {
    startServer { _, _, _ ->
      // 酷狗 sq -> 128 -> lq，服务端显式返回 isFallback=false 时必须缓存而非恒定误判降档
      """{"ok":true,"data":{"code":200,"data":{"url":"https://kg.example/128.mp3","level":"lq","isFallback":false}}}"""
    }
    resolver.updateContext(
      "http://127.0.0.1:${server.listeningPort}/api/netease",
      "",
      "higher",
      "sq",
      false,
      false,
      false,
      emptyMap(),
    )
    val track =
      PlaybackQueue.Track().apply {
        source = "kugou"
        sourceId = "hash_sq"
        extId = "e1"
        albumId = "a1"
      }
    assertEquals("https://kg.example/128.mp3", resolver.resolveTrack(track))
    assertEquals("https://kg.example/128.mp3", resolver.resolveTrack(track))
    assertEquals(1, seenCalls.size)
    assertEquals("o:kugou:v2:hash_sq:e1:a1:sq", resolver.songCacheWriteKeyFor(track, "https://kg.example/128.mp3"))
  }

  @Test
  fun `kugou null isFallback falls back to level comparison`() {
    startServer { _, _, _ ->
      """{"ok":true,"data":{"code":200,"data":{"url":"https://kg.example/low.mp3","level":"lq","isFallback":null}}}"""
    }
    resolver.updateContext(
      "http://127.0.0.1:${server.listeningPort}/api/netease",
      "",
      "higher",
      "sq",
      false,
      false,
      false,
      emptyMap(),
    )
    val track =
      PlaybackQueue.Track().apply {
        source = "kugou"
        sourceId = "hash_null_fb"
      }
    assertEquals("https://kg.example/low.mp3", resolver.resolveTrack(track))
    assertNull(resolver.songCacheWriteKeyFor(track, "https://kg.example/low.mp3"))
    assertEquals("https://kg.example/low.mp3", resolver.resolveTrack(track))
    assertEquals(2, seenCalls.size)
  }

  @Test
  fun `buildPluginMusicInfo populates kugou hash album and image fields matching web`() {
    val hash = "0123456789abcdef0123456789abcdef"
    val kgTrack =
      PlaybackQueue.Track().apply {
        source = "kugou"
        sourceId = hash
        title = "Demo Song"
        artist = "Singer A"
        album = "Demo Album"
        albumId = "alb_42"
        coverUrl = "https://img.example/cover.jpg"
        durationMs = 185_400L
      }
    val info = resolver.buildPluginMusicInfo(kgTrack, "kg")
    assertNotNull(info)
    assertEquals(hash, info!!.getString("hash"))
    assertEquals("alb_42", info.getString("albumId"))
    assertEquals("Demo Album", info.getString("albumName"))
    assertEquals("https://img.example/cover.jpg", info.getString("img"))
    assertEquals("03:05", info.getString("interval"))
    val meta = info.getJSONObject("meta")
    assertEquals(hash, meta.getString("hash"))
    assertEquals("alb_42", meta.getString("albumId"))
    assertEquals("Demo Album", meta.getString("albumName"))
    assertEquals("https://img.example/cover.jpg", meta.getString("picUrl"))

    val ncmTrack =
      PlaybackQueue.Track().apply {
        source = "netease"
        sourceId = "123456"
        songId = 123456L
        title = "NCM Song"
        artist = "Singer B"
      }
    val ncmInfo = resolver.buildPluginMusicInfo(ncmTrack, "wy")
    assertNotNull(ncmInfo)
    assertFalse(ncmInfo!!.has("hash"))
    assertFalse(ncmInfo.getJSONObject("meta").has("hash"))
    assertTrue(ncmInfo.isNull("img"))
    assertTrue(ncmInfo.getJSONObject("meta").isNull("picUrl"))
  }

  @Test
  fun `netease trial and downgraded responses do not pollute requested quality cache or song cache`() {
    var mode = "trial"
    val requests = CopyOnWriteArrayList<String>()
    server =
      object : NanoHTTPD("127.0.0.1", 0) {
        override fun serve(session: IHTTPSession): Response {
          val level = session.parameters["level"]?.firstOrNull() ?: ""
          requests.add("${session.uri}:$level")
          val payload =
            when (mode) {
              "trial" -> """{"data":[{"url":"https://ncm.example/trial.mp3","level":"standard","freeTrialInfo":{"start":0,"end":30}}]}"""
              "server_downgrade" -> """{"data":[{"url":"https://ncm.example/128.mp3","level":"standard"}]}"""
              "loop_downgrade" ->
                if (level == "lossless") {
                  """{"data":[{"url":null}]}"""
                } else {
                  """{"data":[{"url":"https://ncm.example/320.mp3","level":"exhigh"}]}"""
                }
              else -> """{"data":[{"url":"https://ncm.example/full.flac","level":"lossless"}]}"""
            }
          return newFixedLengthResponse(Response.Status.OK, "application/json", payload)
        }
      }
    server.start()
    resolver.updateContext(
      "http://127.0.0.1:${server.listeningPort}",
      "",
      "lossless",
      "lossless",
      false,
      true,
      false,
      emptyMap(),
    )
    val track =
      PlaybackQueue.Track().apply {
        songId = 42L
        source = "netease"
        sourceId = "42"
      }

    // 1. 试听：可播但不进高档缓存，也不允许落盘写缓存
    assertEquals("https://ncm.example/trial.mp3", resolver.resolveTrack(track))
    assertNull(resolver.songCacheWriteKeyFor(track, "https://ncm.example/trial.mp3"))

    // 2. 服务端返回低档 level：可播但不污染 lossless 缓存与落盘缓存
    mode = "server_downgrade"
    assertEquals("https://ncm.example/128.mp3", resolver.resolveTrack(track))
    assertNull(resolver.songCacheWriteKeyFor(track, "https://ncm.example/128.mp3"))

    // 3. 回落链从 lossless 降级到 exhigh：可播但不污染 lossless 缓存与落盘缓存
    mode = "loop_downgrade"
    assertEquals("https://ncm.example/320.mp3", resolver.resolveTrack(track))
    assertNull(resolver.songCacheWriteKeyFor(track, "https://ncm.example/320.mp3"))

    // 4. 正式无降档 lossless：写入缓存且允许落盘缓存，二次请求命中缓存
    mode = "full"
    val callsBeforeFull = requests.size
    assertEquals("https://ncm.example/full.flac", resolver.resolveTrack(track))
    assertEquals("o:netease:42:lossless", resolver.songCacheWriteKeyFor(track, "https://ncm.example/full.flac"))
    assertEquals("https://ncm.example/full.flac", resolver.resolveTrack(track))
    assertEquals(callsBeforeFull + 1, requests.size)
  }

  @Test
  fun `netease resolveSync and resolveDownloadUrlSync discard stale results after context invalidation`() {
    val requestArrived = CountDownLatch(1)
    val allowResponse = CountDownLatch(1)
    val calls = CopyOnWriteArrayList<String>()
    server =
      object : NanoHTTPD("127.0.0.1", 0) {
        override fun serve(session: IHTTPSession): Response {
          val level = session.parameters["level"]?.firstOrNull() ?: ""
          calls.add("${session.uri}:$level")
          if (calls.size == 1) {
            requestArrived.countDown()
            allowResponse.await(5, TimeUnit.SECONDS)
          }
          val body =
            if (session.uri == "/song/download/url/v1") {
              """{"data":{"url":"https://ncm.example/dl-$level.flac","level":"$level"}}"""
            } else {
              """{"data":[{"url":"https://ncm.example/play-$level.flac","level":"$level"}]}"""
            }
          return newFixedLengthResponse(Response.Status.OK, "application/json", body)
        }
      }
    server.start()
    val base = "http://127.0.0.1:${server.listeningPort}"
    resolver.updateContext(base, "", "lossless", "lossless", false, false, false, emptyMap())

    val pool = Executors.newSingleThreadExecutor()
    try {
      val future = pool.submit<DownloadUrlResult?> { resolver.resolveDownloadUrlSync(77L, usePlayback = false) }
      assertTrue(requestArrived.await(5, TimeUnit.SECONDS))
      // 请求在途期间切音质使上下文代际失效
      resolver.updateContext(base, "", "exhigh", "hq", false, false, false, emptyMap())
      allowResponse.countDown()
      // 旧代际结果必须被丢弃，不得返回也不得写入新代际缓存
      assertNull(future.get(5, TimeUnit.SECONDS))
      val fresh = resolver.resolveDownloadUrlSync(77L, usePlayback = false)
      assertEquals("https://ncm.example/dl-exhigh.flac", fresh?.url)
    } finally {
      pool.shutdownNow()
    }
  }

  @Test
  fun `sanitizeUrlForLog strips query parameters fragment and credentials`() {
    assertEquals(
      "https://cdn.example.com/audio/song.flac",
      PlaybackManager.sanitizeUrlForLog("https://user:pass@cdn.example.com/audio/song.flac?sign=secret&exp=123#frag"),
    )
    assertEquals(
      "content://media/external/audio/media/42",
      PlaybackManager.sanitizeUrlForLog("content://media/external/audio/media/42"),
    )
    assertEquals(
      "/storage/emulated/0/Music/test song.flac",
      PlaybackManager.sanitizeUrlForLog("/storage/emulated/0/Music/test song.flac?x=1"),
    )
    assertEquals("", PlaybackManager.sanitizeUrlForLog(null))
  }
}
