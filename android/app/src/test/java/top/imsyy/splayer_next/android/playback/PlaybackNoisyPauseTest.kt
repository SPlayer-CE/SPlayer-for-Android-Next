package top.imsyy.splayer_next.android.playback

import android.content.SharedPreferences
import androidx.media3.common.Player
import java.lang.reflect.Proxy
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackNoisyPauseTest {
  private fun shouldPause(
    enabled: Boolean = true,
    receiverMatches: Boolean = true,
    hasPlayer: Boolean = true,
    playWhenReady: Boolean = true,
    playbackState: Int = Player.STATE_READY,
    pendingPreloadOnly: Boolean? = null,
    recovering: Boolean = false,
    fmRefillPending: Boolean = false,
  ): Boolean =
    PlaybackManager.shouldPauseForBecomingNoisy(
      enabled = enabled,
      receiverMatches = receiverMatches,
      hasPlayer = hasPlayer,
      playWhenReady = playWhenReady,
      playbackState = playbackState,
      pendingPreloadOnly = pendingPreloadOnly,
      recovering = recovering,
      fmRefillPending = fmRefillPending,
    )

  @Test
  fun `disabled setting ignores active and pending playback`() {
    assertFalse(shouldPause(enabled = false))
    assertFalse(shouldPause(enabled = false, pendingPreloadOnly = false))
  }

  @Test
  fun `stale receiver after shutdown cannot pause a new session`() {
    assertFalse(shouldPause(receiverMatches = false))
    assertFalse(shouldPause(receiverMatches = false, pendingPreloadOnly = false))
  }

  @Test
  fun `absent idle and ended players do not pause`() {
    assertFalse(shouldPause(hasPlayer = false))
    assertFalse(shouldPause(playbackState = Player.STATE_IDLE))
    assertFalse(shouldPause(playbackState = Player.STATE_ENDED))
  }

  @Test
  fun `ready and buffering players pause only with play intent`() {
    assertTrue(shouldPause(playbackState = Player.STATE_READY))
    assertFalse(shouldPause(playbackState = Player.STATE_READY, playWhenReady = false))
    assertTrue(shouldPause(playbackState = Player.STATE_BUFFERING))
    assertFalse(shouldPause(playbackState = Player.STATE_BUFFERING, playWhenReady = false))
  }

  @Test
  fun `pending playback pauses before a player exists but preloading alone does not`() {
    assertTrue(shouldPause(hasPlayer = false, playWhenReady = false, playbackState = Player.STATE_IDLE, pendingPreloadOnly = false))
    assertFalse(shouldPause(hasPlayer = false, playWhenReady = false, playbackState = Player.STATE_IDLE, pendingPreloadOnly = true))
    assertTrue(shouldPause(pendingPreloadOnly = true))
  }

  @Test
  fun `recovery during idle and in-flight fm refill pause on becoming noisy`() {
    assertTrue(shouldPause(playbackState = Player.STATE_IDLE, recovering = true))
    assertFalse(shouldPause(playbackState = Player.STATE_IDLE, playWhenReady = false, recovering = true))
    // 在途 FM 续池（含暂停态手动下一首发起的续池）具备自动起播意图，拔耳机必须取消以防扬声器外放。
    assertTrue(shouldPause(playbackState = Player.STATE_ENDED, fmRefillPending = true))
    assertTrue(shouldPause(playbackState = Player.STATE_ENDED, playWhenReady = false, fmRefillPending = true))
  }

  @Test
  fun `pause preference defaults to enabled and remembers both choices`() {
    val prefs = inMemoryPreferences()
    assertTrue(PlaybackManager.readPauseOnDeviceSwitchPref(prefs))

    PlaybackManager.writePauseOnDeviceSwitchPref(prefs, false)
    assertFalse(prefs.getBoolean("pauseOnDeviceSwitch", true))
    assertFalse(PlaybackManager.readPauseOnDeviceSwitchPref(prefs))

    PlaybackManager.writePauseOnDeviceSwitchPref(prefs, true)
    assertTrue(PlaybackManager.readPauseOnDeviceSwitchPref(prefs))
  }

  private fun inMemoryPreferences(): SharedPreferences {
    val saved = mutableMapOf<String, Boolean>()
    val pending = mutableMapOf<String, Boolean>()
    val prefs =
      Proxy.newProxyInstance(
        javaClass.classLoader,
        arrayOf(SharedPreferences::class.java, SharedPreferences.Editor::class.java),
      ) { proxy, method, args ->
        when (method.name) {
          "getBoolean" -> saved[args[0] as String] ?: args[1]
          "edit" -> proxy
          "putBoolean" -> {
            pending[args[0] as String] = args[1] as Boolean
            proxy
          }
          "apply" -> {
            saved.putAll(pending)
            pending.clear()
          }
          else -> error("Unexpected call: ${method.name}")
        }
      }
    return prefs as SharedPreferences
  }
}
