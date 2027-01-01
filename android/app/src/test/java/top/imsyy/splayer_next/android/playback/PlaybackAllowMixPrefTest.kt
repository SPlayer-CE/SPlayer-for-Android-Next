package top.imsyy.splayer_next.android.playback

import android.content.SharedPreferences
import java.lang.reflect.Proxy
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackAllowMixPrefTest {
  @Test
  fun `allow mix with others preference defaults to false and persists toggles`() {
    val prefs = inMemoryPreferences()
    assertFalse(PlaybackManager.readAllowMixWithOthersPref(prefs))

    PlaybackManager.writeAllowMixWithOthersPref(prefs, true)
    assertTrue(PlaybackManager.readAllowMixWithOthersPref(prefs))

    PlaybackManager.writeAllowMixWithOthersPref(prefs, false)
    assertFalse(PlaybackManager.readAllowMixWithOthersPref(prefs))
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
