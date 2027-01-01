package top.imsyy.splayer_next.android.playback

import androidx.media3.common.Player
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal class PlaybackEventLog(
  private val maxEntries: Int = DEFAULT_MAX_ENTRIES,
) {
  private val entries = ArrayDeque<String>()

  @Synchronized
  fun record(
    event: String,
    timestampMs: Long = System.currentTimeMillis(),
  ) {
    val sanitized = sanitizeEvent(event)
    val time = SimpleDateFormat("HH:mm:ss.SSS", Locale.US).format(Date(timestampMs))
    entries.addLast("[$time] $sanitized")
    while (entries.size > maxEntries) {
      entries.removeFirst()
    }
  }

  @Synchronized
  fun snapshot(): List<String> = entries.toList()

  @Synchronized
  fun clear() {
    entries.clear()
  }

  companion object {
    const val DEFAULT_MAX_ENTRIES = 80
    const val MAX_EVENT_LENGTH = 160

    fun sanitizeEvent(event: String): String {
      val singleLine = event.replace('\r', ' ').replace('\n', ' ').trim()
      return if (singleLine.length <= MAX_EVENT_LENGTH) {
        singleLine
      } else {
        singleLine.take(MAX_EVENT_LENGTH) + "..."
      }
    }

    fun playWhenReadyChangeReasonName(reason: Int): String =
      when (reason) {
        Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST -> "USER_REQUEST"
        Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS -> "AUDIO_FOCUS_LOSS"
        Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY -> "AUDIO_BECOMING_NOISY"
        Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE -> "REMOTE"
        Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM -> "END_OF_MEDIA_ITEM"
        Player.PLAY_WHEN_READY_CHANGE_REASON_SUPPRESSED_TOO_LONG -> "SUPPRESSED_TOO_LONG"
        else -> "UNKNOWN($reason)"
      }

    fun playbackSuppressionReasonName(reason: Int): String =
      when (reason) {
        Player.PLAYBACK_SUPPRESSION_REASON_NONE -> "NONE"
        Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS -> "TRANSIENT_AUDIO_FOCUS_LOSS"
        Player.PLAYBACK_SUPPRESSION_REASON_UNSUITABLE_AUDIO_OUTPUT -> "UNSUITABLE_AUDIO_OUTPUT"
        Player.PLAYBACK_SUPPRESSION_REASON_SCRUBBING -> "SCRUBBING"
        else -> "UNKNOWN($reason)"
      }
  }
}
