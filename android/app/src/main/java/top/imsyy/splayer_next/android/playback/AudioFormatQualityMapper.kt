package top.imsyy.splayer_next.android.playback

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import java.util.Locale

/** ExoPlayer 实际解码输入流的音质信息，字段对齐前端 AudioQuality。 */
data class DecodedAudioQuality(
  val codec: String,
  val sampleRate: Int,
  val bitsPerSample: Int,
  val bitRate: Int,
  val channels: Int,
)

/**
 * 将 Media3 [Format] 映射为应用层 [DecodedAudioQuality]。
 *
 * <p>对齐上游桌面端“以实际解码输出为准”原则：直接读取解码器输入端原始采样率、位深、
 * 编解码器与码率，不受系统 AudioTrack 48kHz 重采样干扰，也不按偏好档位盲猜。
 */
@UnstableApi
object AudioFormatQualityMapper {
  private const val BITS_8 = 8
  private const val BITS_16 = 16
  private const val BITS_24 = 24
  private const val BITS_32 = 32
  private const val DEFAULT_CHANNELS = 2
  private const val BITS_PER_BYTE = 8L
  private const val MS_PER_SECOND = 1000L

  fun fromFormat(
    format: Format?,
    fallbackBitRate: Int = 0,
  ): DecodedAudioQuality? {
    if (format == null) return null
    val effectiveBitRate =
      when {
        format.averageBitrate > 0 -> format.averageBitrate
        format.peakBitrate > 0 -> format.peakBitrate
        format.bitrate > 0 -> format.bitrate
        else -> fallbackBitRate.coerceAtLeast(0)
      }
    return fromRaw(
      mimeType = format.sampleMimeType,
      sampleRate = format.sampleRate,
      pcmEncoding = format.pcmEncoding,
      channelCount = format.channelCount,
      bitRate = effectiveBitRate,
    )
  }

  fun fromRaw(
    mimeType: String?,
    sampleRate: Int,
    pcmEncoding: Int,
    channelCount: Int,
    bitRate: Int,
  ): DecodedAudioQuality? {
    val codec = mapMimeTypeToCodec(mimeType)
    if (codec == "unknown" && sampleRate <= 0 && bitRate <= 0) return null
    val resolvedSampleRate = if (sampleRate > 0) sampleRate else 0
    val resolvedChannels = if (channelCount > 0) channelCount else DEFAULT_CHANNELS
    val resolvedBits = mapPcmEncodingToBits(pcmEncoding)
    return DecodedAudioQuality(
      codec = codec,
      sampleRate = resolvedSampleRate,
      bitsPerSample = resolvedBits,
      bitRate = bitRate.coerceAtLeast(0),
      channels = resolvedChannels,
    )
  }

  fun estimateBitRate(
    contentLengthBytes: Long,
    durationMs: Long,
  ): Int {
    if (contentLengthBytes <= 0L || durationMs <= 0L) return 0
    val bps = (contentLengthBytes * BITS_PER_BYTE * MS_PER_SECOND) / durationMs
    return bps.coerceIn(0L, Int.MAX_VALUE.toLong()).toInt()
  }

  private fun mapMimeTypeToCodec(mimeType: String?): String {
    val normalized = mimeType?.trim()?.lowercase(Locale.ROOT) ?: return "unknown"
    return when (normalized) {
      MimeTypes.AUDIO_FLAC,
      "audio/x-flac",
      -> "flac"
      MimeTypes.AUDIO_MPEG,
      MimeTypes.AUDIO_MPEG_L1,
      MimeTypes.AUDIO_MPEG_L2,
      -> "mp3"
      MimeTypes.AUDIO_AAC,
      "audio/aac",
      "audio/mp4",
      -> "aac"
      MimeTypes.AUDIO_ALAC,
      "audio/x-alac",
      -> "alac"
      MimeTypes.AUDIO_VORBIS -> "ogg"
      MimeTypes.AUDIO_OPUS -> "opus"
      MimeTypes.AUDIO_RAW,
      "audio/wav",
      "audio/x-wav",
      -> "wav"
      "audio/aiff",
      "audio/x-aiff",
      -> "aiff"
      "audio/ape",
      "audio/x-ape",
      -> "ape"
      else ->
        if (normalized.startsWith("audio/")) {
          normalized.removePrefix("audio/").ifEmpty { "unknown" }
        } else {
          "unknown"
        }
    }
  }

  private fun mapPcmEncodingToBits(pcmEncoding: Int): Int =
    when (pcmEncoding) {
      C.ENCODING_PCM_8BIT -> BITS_8
      C.ENCODING_PCM_16BIT,
      C.ENCODING_PCM_16BIT_BIG_ENDIAN,
      -> BITS_16
      C.ENCODING_PCM_24BIT,
      C.ENCODING_PCM_24BIT_BIG_ENDIAN,
      -> BITS_24
      C.ENCODING_PCM_32BIT,
      C.ENCODING_PCM_32BIT_BIG_ENDIAN,
      C.ENCODING_PCM_FLOAT,
      -> BITS_32
      else -> 0
    }
}
