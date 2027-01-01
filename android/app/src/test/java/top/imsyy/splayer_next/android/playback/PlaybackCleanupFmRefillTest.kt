package top.imsyy.splayer_next.android.playback

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackCleanupFmRefillTest {
  @Test
  fun `normal fm refill aborts after refill generation changes`() {
    assertTrue(
      PlaybackManager.shouldAbortFmRefill(
        refillGen = 1L,
        currentRefillGen = 2L,
        personalFmMode = true,
        recoveryGen = null,
        tokenMatches = true,
        canContinueRecoveryAdvance = true,
      ),
    )
  }

  @Test
  fun `normal fm refill aborts after leaving fm mode`() {
    assertTrue(
      PlaybackManager.shouldAbortFmRefill(
        refillGen = 1L,
        currentRefillGen = 1L,
        personalFmMode = false,
        recoveryGen = null,
        tokenMatches = true,
        canContinueRecoveryAdvance = true,
      ),
    )
  }

  @Test
  fun `normal fm refill continues when only api context token changes`() {
    assertFalse(
      PlaybackManager.shouldAbortFmRefill(
        refillGen = 1L,
        currentRefillGen = 1L,
        personalFmMode = true,
        recoveryGen = null,
        tokenMatches = false,
        canContinueRecoveryAdvance = true,
      ),
    )
  }

  @Test
  fun `recovery fm refill aborts when token mismatches or advance guard fails`() {
    assertTrue(
      PlaybackManager.shouldAbortFmRefill(
        refillGen = 1L,
        currentRefillGen = 1L,
        personalFmMode = true,
        recoveryGen = 10L,
        tokenMatches = false,
        canContinueRecoveryAdvance = true,
      ),
    )
    assertTrue(
      PlaybackManager.shouldAbortFmRefill(
        refillGen = 1L,
        currentRefillGen = 1L,
        personalFmMode = true,
        recoveryGen = 10L,
        tokenMatches = true,
        canContinueRecoveryAdvance = false,
      ),
    )
  }

  @Test
  fun `recovery fm refill continues with matching generation token and advance guard`() {
    assertFalse(
      PlaybackManager.shouldAbortFmRefill(
        refillGen = 1L,
        currentRefillGen = 1L,
        personalFmMode = true,
        recoveryGen = 10L,
        tokenMatches = true,
        canContinueRecoveryAdvance = true,
      ),
    )
  }
}
