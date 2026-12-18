package top.imsyy.splayer_next.android.playback

import android.util.Log
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import org.json.JSONObject

/** 车载蓝牙歌词时间轴的一行（毫秒基准 + 行文本） */
internal data class CarLyricLine(
  val startMs: Long,
  val text: String,
)

/**
 * 原生歌词兜底取源。
 *
 * 歌词解析与音源调度原本只存在于 WebView，App 进入后台/锁屏后渲染层不再推送时间轴，
 * 原生切歌就会丢失下一首的歌词。这里直接向内嵌 API（走 Kotlin 本地服务代理）取歌词，
 * 解析出行级时间轴交给 [PlaybackManager] 的原生推进逻辑，彻底不依赖 WebView。
 */
internal object CarLyricTimeline {
  private const val TAG = "CarLyricTimeline"
  private const val API_ORIGIN = "http://127.0.0.1:13962"
  private const val CONNECT_TIMEOUT_MS = 3000
  private const val READ_TIMEOUT_MS = 8000
  private val SUPPORTED_PLATFORMS = setOf("netease", "qqmusic", "kugou")
  private val LRC_TIME = Regex("""\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?]""")
  private val WORD_TAG = Regex("""[(<]\s*\d+\s*,\s*\d+[^)>]*[)>]""")

  /**
   * 解析在线取词平台：仅支持的平台才走在线兜底，本地/流媒体/未知来源返回 null
   * @param source - 曲目来源标识
   * @returns 平台标识或 null
   */
  fun resolvePlatform(source: String): String? {
    val normalized = source.trim().lowercase()
    return normalized.takeIf { it in SUPPORTED_PLATFORMS }
  }

  /** 拉取并解析当前曲目的行级歌词；失败或无歌词返回空列表 */
  fun fetch(metadata: PlaybackManager.TrackMetadata?): List<CarLyricLine> {
    if (metadata == null || metadata.title.isBlank()) return emptyList()
    if (resolvePlatform(metadata.source) == null) return emptyList()
    val content =
      try {
        requestLyricContent(metadata)
      } catch (e: Exception) {
        Log.w(TAG, "fetch lyric failed title=${metadata.title}", e)
        null
      } ?: return emptyList()
    return parse(content)
  }

  private fun requestLyricContent(metadata: PlaybackManager.TrackMetadata): String? {
    val platform = resolvePlatform(metadata.source) ?: return null
    // 与前端一致：网易云直接用曲目 ID 精准取词，其余平台走曲名匹配
    if (platform == "netease" && metadata.songId > 0L) {
      val byId =
        JSONObject()
          .put("platform", platform)
          .put("id", metadata.songId.toString())
      requestContent("/api/lyrics/matchById", byId, metadata.title)?.let { return it }
    }
    val track =
      JSONObject()
        .put("title", metadata.title)
        .put("artist", metadata.artist)
        .put("album", metadata.album)
        .put("duration", metadata.durationMs)
    val byQuery =
      JSONObject()
        .put("platform", platform)
        .put("track", track)
    return requestContent("/api/lyrics/matchByQuery", byQuery, metadata.title)
  }

  private fun requestContent(
    path: String,
    body: JSONObject,
    title: String,
  ): String? {
    val payload = body.toString().toByteArray(StandardCharsets.UTF_8)
    var connection: HttpURLConnection? = null
    return try {
      connection = URL("$API_ORIGIN$path").openConnection() as HttpURLConnection
      connection.requestMethod = "POST"
      connection.connectTimeout = CONNECT_TIMEOUT_MS
      connection.readTimeout = READ_TIMEOUT_MS
      connection.setRequestProperty("Accept", "application/json")
      connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
      connection.doOutput = true
      connection.setFixedLengthStreamingMode(payload.size)
      connection.outputStream.use { it.write(payload) }
      if (connection.responseCode != HttpURLConnection.HTTP_OK) {
        Log.w(TAG, "lyric http=${connection.responseCode} path=$path title=$title")
        return null
      }
      val text = connection.inputStream.bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
      val root = JSONObject(text)
      val data = if (root.optBoolean("ok", false)) root.optJSONObject("data") else null
      data?.optString("content")?.takeIf { it.isNotBlank() }
    } finally {
      connection?.disconnect()
    }
  }

  /**
   * 解析行级歌词。逐字格式（yrc/qrc/krc）只取每行拼接后的文本，
   * 行首时间戳即该行起始时间；其余按标准 LRC 处理。
   */
  fun parse(content: String): List<CarLyricLine> {
    val lines = ArrayList<CarLyricLine>()
    content.lineSequence().forEach { raw ->
      val line = raw.trim()
      if (line.isEmpty()) return@forEach
      val bracketed = parseBracketedLine(line)
      if (bracketed != null) {
        if (bracketed.text.isNotEmpty()) lines.add(bracketed)
        return@forEach
      }
      parseLrcLine(line, lines)
    }
    return lines.sortedBy { it.startMs }
  }

  /** 逐字格式：`[startMs,duration](start,dur,0)字(start,dur,0)词…` */
  private fun parseBracketedLine(line: String): CarLyricLine? {
    if (!line.startsWith("[")) return null
    val close = line.indexOf(']')
    if (close <= 0) return null
    val startMs =
      line
        .substring(1, close)
        .substringBefore(',')
        .trim()
        .toLongOrNull() ?: return null
    val text = WORD_TAG.replace(line.substring(close + 1), "").trim()
    return CarLyricLine(startMs, text)
  }

  /** 标准 LRC：一行可带多个时间标签 */
  private fun parseLrcLine(
    line: String,
    out: MutableList<CarLyricLine>,
  ) {
    val matches = LRC_TIME.findAll(line).toList()
    if (matches.isEmpty()) return
    val text = line.substring(matches.last().range.last + 1).trim()
    if (text.isEmpty()) return
    for (match in matches) {
      val minute = match.groupValues[1].toLongOrNull() ?: continue
      val second = match.groupValues[2].toLongOrNull() ?: continue
      val fraction = match.groupValues[3].padEnd(3, '0').toLongOrNull() ?: 0L
      out.add(CarLyricLine((minute * 60 + second) * 1000 + fraction, text))
    }
  }
}
