package top.imsyy.splayer_next.android.playback

import androidx.media3.common.Player
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackEventLogTest {
  @Test
  fun `event log keeps recent entries in order and clears`() {
    val log = PlaybackEventLog(maxEntries = 3)
    log.record("first", timestampMs = 0L)
    log.record("second", timestampMs = 1_000L)
    log.record("third", timestampMs = 2_000L)
    log.record("fourth", timestampMs = 3_000L)

    val entries = log.snapshot()
    assertEquals(3, entries.size)
    assertTrue(entries[0].endsWith("] second"))
    assertTrue(entries[1].endsWith("] third"))
    assertTrue(entries[2].endsWith("] fourth"))
    val format = Regex("""^\[\d{2}:\d{2}:\d{2}\.\d{3}] .*$""")
    entries.forEach { assertTrue("unexpected format: $it", format.matches(it)) }

    log.clear()
    assertTrue(log.snapshot().isEmpty())
  }

  @Test
  fun `event log flattens newlines and truncates long payloads`() {
    val log = PlaybackEventLog(maxEntries = 2)
    val huge = "line1\r\nline2 " + "x".repeat(PlaybackEventLog.MAX_EVENT_LENGTH + 40)
    log.record(huge, timestampMs = 1_000L)
    val entry = log.snapshot().single()
    assertFalse(entry.contains('\n'))
    assertFalse(entry.contains('\r'))
    assertTrue(entry.endsWith("..."))
    // "[HH:mm:ss.SSS] " 占 15 字符，加上 MAX_EVENT_LENGTH 与 "..."
    assertEquals(15 + PlaybackEventLog.MAX_EVENT_LENGTH + 3, entry.length)
  }

  @Test
  fun `event log default capacity drops oldest entries`() {
    val log = PlaybackEventLog()
    assertEquals(80, PlaybackEventLog.DEFAULT_MAX_ENTRIES)
    val total = PlaybackEventLog.DEFAULT_MAX_ENTRIES + 5
    for (index in 0 until total) {
      log.record("event-$index", timestampMs = index.toLong())
    }

    val entries = log.snapshot()
    assertEquals(PlaybackEventLog.DEFAULT_MAX_ENTRIES, entries.size)
    assertTrue(entries.first().endsWith("] event-5"))
    assertTrue(entries.last().endsWith("] event-84"))
  }

  @Test
  fun `event log maps play when ready change reasons`() {
    assertEquals(
      "USER_REQUEST",
      PlaybackEventLog.playWhenReadyChangeReasonName(
        Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST,
      ),
    )
    assertEquals(
      "AUDIO_FOCUS_LOSS",
      PlaybackEventLog.playWhenReadyChangeReasonName(
        Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS,
      ),
    )
    assertEquals(
      "AUDIO_BECOMING_NOISY",
      PlaybackEventLog.playWhenReadyChangeReasonName(
        Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY,
      ),
    )
    assertEquals(
      "REMOTE",
      PlaybackEventLog.playWhenReadyChangeReasonName(
        Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE,
      ),
    )
    assertEquals(
      "END_OF_MEDIA_ITEM",
      PlaybackEventLog.playWhenReadyChangeReasonName(
        Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM,
      ),
    )
    assertEquals(
      "SUPPRESSED_TOO_LONG",
      PlaybackEventLog.playWhenReadyChangeReasonName(
        Player.PLAY_WHEN_READY_CHANGE_REASON_SUPPRESSED_TOO_LONG,
      ),
    )
    assertEquals("UNKNOWN(999)", PlaybackEventLog.playWhenReadyChangeReasonName(999))
  }

  @Test
  fun `event log maps playback suppression reasons`() {
    assertEquals(
      "NONE",
      PlaybackEventLog.playbackSuppressionReasonName(Player.PLAYBACK_SUPPRESSION_REASON_NONE),
    )
    assertEquals(
      "TRANSIENT_AUDIO_FOCUS_LOSS",
      PlaybackEventLog.playbackSuppressionReasonName(
        Player.PLAYBACK_SUPPRESSION_REASON_TRANSIENT_AUDIO_FOCUS_LOSS,
      ),
    )
    assertEquals(
      "UNSUITABLE_AUDIO_OUTPUT",
      PlaybackEventLog.playbackSuppressionReasonName(
        Player.PLAYBACK_SUPPRESSION_REASON_UNSUITABLE_AUDIO_OUTPUT,
      ),
    )
    assertEquals(
      "SCRUBBING",
      PlaybackEventLog.playbackSuppressionReasonName(Player.PLAYBACK_SUPPRESSION_REASON_SCRUBBING),
    )
    assertEquals("UNKNOWN(999)", PlaybackEventLog.playbackSuppressionReasonName(999))
  }

  @Test
  fun `emit error log strips signed url params and local file paths`() {
    val signedUrl = "https://m8.music.126.net/abc/song.flac?vkey=SECRET_VKEY&wsSecret=DEAD_BEEF&cookie=MUSIC_U=999"
    val line = PlaybackManager.formatEmitErrorLog(2004, 12345L, signedUrl)
    assertEquals("emitError code=2004 songId=12345 host=m8.music.126.net", line)
    assertFalse(line.contains("SECRET_VKEY"))
    assertFalse(line.contains("DEAD_BEEF"))
    assertFalse(line.contains("MUSIC_U"))
    assertFalse(line.contains("?"))

    val localPathLine = PlaybackManager.formatEmitErrorLog(2005, 67890L, "file:///storage/emulated/0/Music/Private Track.flac")
    assertEquals("emitError code=2005 songId=67890 host=unknown", localPathLine)
    assertFalse(localPathLine.contains("Private Track"))

    val eventLog = PlaybackEventLog(maxEntries = 4)
    eventLog.record(line, timestampMs = 5_000L)
    val exported = eventLog.snapshot().single()
    assertTrue(exported.endsWith("] emitError code=2004 songId=12345 host=m8.music.126.net"))
  }
}
