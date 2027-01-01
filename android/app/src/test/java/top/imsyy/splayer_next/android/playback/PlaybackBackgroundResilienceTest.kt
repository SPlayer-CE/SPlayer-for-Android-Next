package top.imsyy.splayer_next.android.playback

import androidx.media3.common.Player
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackBackgroundResilienceTest {
  @Test
  fun `stale metadata generation boundaries`() {
    assertFalse(PlaybackManager.isStaleMetadataGeneration(0L, 5L))
    assertFalse(PlaybackManager.isStaleMetadataGeneration(3L, 0L))
    assertTrue(PlaybackManager.isStaleMetadataGeneration(3L, 5L))
    assertFalse(PlaybackManager.isStaleMetadataGeneration(5L, 5L))
    assertFalse(PlaybackManager.isStaleMetadataGeneration(7L, 5L))
  }

  @Test
  fun `metadata playbackGeneration normalization rejects invalid and overflowing values`() {
    assertEquals(0L, AndroidMediaSessionManager.normalizePlaybackGeneration(0.0))
    assertEquals(0L, AndroidMediaSessionManager.normalizePlaybackGeneration(-5.0))
    assertEquals(0L, AndroidMediaSessionManager.normalizePlaybackGeneration(Double.NaN))
    assertEquals(0L, AndroidMediaSessionManager.normalizePlaybackGeneration(Double.POSITIVE_INFINITY))
    assertEquals(0L, AndroidMediaSessionManager.normalizePlaybackGeneration(1e30))
    assertEquals(7L, AndroidMediaSessionManager.normalizePlaybackGeneration(7.0))
    assertEquals(3_000_000_000L, AndroidMediaSessionManager.normalizePlaybackGeneration(3_000_000_000.0))
  }

  @Test
  fun `url expire retry allows first attempt or new track and blocks during cooldown`() {
    assertTrue(PlaybackManager.shouldAllowUrlExpireRetry(false, true, 0L, 1_000L))
    assertTrue(PlaybackManager.shouldAllowUrlExpireRetry(true, false, 0L, 1_000L))
    assertFalse(PlaybackManager.shouldAllowUrlExpireRetry(true, true, 0L, 1_000_000L))
    assertFalse(PlaybackManager.shouldAllowUrlExpireRetry(true, true, 5_000L, 5_000L + 59_999L))
    assertTrue(PlaybackManager.shouldAllowUrlExpireRetry(true, true, 5_000L, 5_000L + 60_000L))
    assertTrue(
      PlaybackManager.shouldAllowUrlExpireRetry(
        urlExpireRetried = true,
        sameTrack = true,
        recoveredAtMs = 5_000L,
        nowElapsedMs = 6_000L,
        rearmIntervalMs = 1_000L,
      ),
    )
  }

  @Test
  fun `foreground gate keeps active work and releases paused idle buffering and ended states`() {
    assertTrue(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_READY,
        playWhenReady = true,
        remoteIsPlaying = false,
      ),
    )
    assertTrue(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_BUFFERING,
        playWhenReady = true,
        remoteIsPlaying = false,
      ),
    )
    assertFalse(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_READY,
        playWhenReady = false,
        remoteIsPlaying = false,
      ),
    )
    assertFalse(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_IDLE,
        playWhenReady = false,
        remoteIsPlaying = false,
      ),
    )
    assertFalse(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_BUFFERING,
        playWhenReady = false,
        remoteIsPlaying = false,
      ),
    )
    assertFalse(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_ENDED,
        playWhenReady = true,
        remoteIsPlaying = false,
      ),
    )
    assertTrue(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_IDLE,
        playWhenReady = false,
        remoteIsPlaying = false,
        hasActiveBackgroundWork = true,
      ),
    )
    assertTrue(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_ENDED,
        playWhenReady = true,
        remoteIsPlaying = false,
        hasActiveBackgroundWork = true,
      ),
    )
    assertTrue(
      PlaybackManager.shouldStayForeground(
        remoteMode = true,
        playbackState = Player.STATE_READY,
        playWhenReady = false,
        remoteIsPlaying = true,
      ),
    )
    assertFalse(
      PlaybackManager.shouldStayForeground(
        remoteMode = true,
        playbackState = Player.STATE_READY,
        playWhenReady = true,
        remoteIsPlaying = false,
      ),
    )
  }

  @Test
  fun `resume skips idle rebuild while recovery is already in flight`() {
    assertFalse(
      PlaybackManager.shouldRebuildIdlePlayerOnResume(
        playbackState = Player.STATE_IDLE,
        currentSource = "https://audio.example/expired",
        recoveryInFlight = true,
      ),
    )
    assertTrue(
      PlaybackManager.shouldRebuildIdlePlayerOnResume(
        playbackState = Player.STATE_IDLE,
        currentSource = "https://audio.example/valid",
        recoveryInFlight = false,
      ),
    )
    assertFalse(
      PlaybackManager.shouldRebuildIdlePlayerOnResume(
        playbackState = Player.STATE_READY,
        currentSource = "https://audio.example/valid",
        recoveryInFlight = false,
      ),
    )
    assertFalse(
      PlaybackManager.shouldRebuildIdlePlayerOnResume(
        playbackState = Player.STATE_IDLE,
        currentSource = "",
        recoveryInFlight = false,
      ),
    )
  }

  @Test
  fun `background play with detached service defers until service attach then plays`() {
    val coordinator = PlaybackManager.DeferredPlaybackCoordinator()
    val snapshot =
      PlaybackManager.PendingDeferredPlayback(
        reason = "resume",
        playbackGeneration = 7L,
        trackKey = "netease:1001",
        source = "https://m8.music.126.net/song.flac",
        resolveToken = 3L,
      )

    val beforeAttach =
      PlaybackManager.resolvePlaybackStartAction(
        foregroundStatus = PlaybackManager.ForegroundStartStatus.STARTING,
        appInForeground = false,
        allowMixWithOthers = false,
      )
    assertEquals(PlaybackManager.PlaybackStartAction.DEFER_UNTIL_SERVICE_ATTACH, beforeAttach)
    coordinator.defer(snapshot)
    assertTrue(coordinator.isPending())
    assertTrue(
      PlaybackManager.hasActiveBackgroundPlaybackWork(
        recoveryInFlight = false,
        pendingPreloadOnly = null,
        fmRefillInFlight = false,
        deferredPlayPending = coordinator.isPending(),
      ),
    )

    // Service attaches and calls startForeground() before consuming deferred playback.
    val resumed =
      coordinator.consumeOnServiceAttach(
        currentGeneration = 7L,
        currentTrackKey = "netease:1001",
        currentSource = "https://m8.music.126.net/song.flac",
        currentResolveToken = 3L,
        remoteMode = false,
        togetherRoomMode = false,
      )
    assertEquals(snapshot, resumed)
    assertFalse(coordinator.isPending())

    val afterAttach =
      PlaybackManager.resolvePlaybackStartAction(
        foregroundStatus = PlaybackManager.ForegroundStartStatus.READY,
        appInForeground = false,
        allowMixWithOthers = false,
      )
    assertEquals(PlaybackManager.PlaybackStartAction.PLAY_NOW, afterAttach)
  }

  @Test
  fun `blocked foreground start aborts background audio focus play without mix mode`() {
    assertEquals(
      PlaybackManager.PlaybackStartAction.ABORT_BLOCKED,
      PlaybackManager.resolvePlaybackStartAction(
        foregroundStatus = PlaybackManager.ForegroundStartStatus.BLOCKED,
        appInForeground = false,
        allowMixWithOthers = false,
      ),
    )
    assertEquals(
      PlaybackManager.PlaybackStartAction.PLAY_NOW,
      PlaybackManager.resolvePlaybackStartAction(
        foregroundStatus = PlaybackManager.ForegroundStartStatus.BLOCKED,
        appInForeground = true,
        allowMixWithOthers = false,
      ),
    )
    assertEquals(
      PlaybackManager.PlaybackStartAction.PLAY_NOW,
      PlaybackManager.resolvePlaybackStartAction(
        foregroundStatus = PlaybackManager.ForegroundStartStatus.BLOCKED,
        appInForeground = false,
        allowMixWithOthers = true,
      ),
    )
    assertEquals(
      PlaybackManager.PlaybackStartAction.PLAY_NOW,
      PlaybackManager.resolvePlaybackStartAction(
        foregroundStatus = PlaybackManager.ForegroundStartStatus.STARTING,
        appInForeground = true,
        allowMixWithOthers = false,
      ),
    )
  }

  @Test
  fun `pause or track switch while waiting for service attach prevents auto play`() {
    val coordinator = PlaybackManager.DeferredPlaybackCoordinator()
    val snapshot =
      PlaybackManager.PendingDeferredPlayback(
        reason = "resume",
        playbackGeneration = 9L,
        trackKey = "netease:2002",
        source = "https://m8.music.126.net/a.mp3",
        resolveToken = 4L,
      )

    coordinator.defer(snapshot)
    assertTrue(
      PlaybackManager.shouldPauseForBecomingNoisy(
        enabled = true,
        receiverMatches = true,
        hasPlayer = true,
        playWhenReady = false,
        playbackState = Player.STATE_READY,
        pendingPreloadOnly = null,
        deferredPlayPending = coordinator.isPending(),
      ),
    )

    // User pauses before service attaches.
    coordinator.cancel()
    assertNull(
      coordinator.consumeOnServiceAttach(
        currentGeneration = 9L,
        currentTrackKey = "netease:2002",
        currentSource = "https://m8.music.126.net/a.mp3",
        currentResolveToken = 4L,
        remoteMode = false,
        togetherRoomMode = false,
      ),
    )

    // Track generation changes before service attaches.
    coordinator.defer(snapshot)
    assertNull(
      coordinator.consumeOnServiceAttach(
        currentGeneration = 10L,
        currentTrackKey = "netease:2002",
        currentSource = "https://m8.music.126.net/a.mp3",
        currentResolveToken = 4L,
        remoteMode = false,
        togetherRoomMode = false,
      ),
    )

    // Resolve token changes before service attaches.
    coordinator.defer(snapshot)
    assertNull(
      coordinator.consumeOnServiceAttach(
        currentGeneration = 9L,
        currentTrackKey = "netease:2002",
        currentSource = "https://m8.music.126.net/a.mp3",
        currentResolveToken = 5L,
        remoteMode = false,
        togetherRoomMode = false,
      ),
    )

    // Entering togetherRoomMode before service attaches cancels auto play.
    coordinator.defer(snapshot)
    assertNull(
      coordinator.consumeOnServiceAttach(
        currentGeneration = 9L,
        currentTrackKey = "netease:2002",
        currentSource = "https://m8.music.126.net/a.mp3",
        currentResolveToken = 4L,
        remoteMode = false,
        togetherRoomMode = true,
      ),
    )
  }

  @Test
  fun `empty fm refill releases foreground grace while keeping retry guard`() {
    val fmState = PlaybackManager.FmRefillState()
    val started = fmState.tryStart() as PlaybackManager.FmRefillStartResult.Started
    val gen = started.generation
    assertTrue(gen > 0L)
    assertTrue(fmState.guard)
    assertTrue(fmState.inFlight)
    assertTrue(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_ENDED,
        playWhenReady = true,
        remoteIsPlaying = false,
        hasActiveBackgroundWork =
          PlaybackManager.hasActiveBackgroundPlaybackWork(
            recoveryInFlight = false,
            pendingPreloadOnly = null,
            fmRefillInFlight = fmState.inFlight,
          ),
      ),
    )

    // Empty list response completes in-flight work and triggers failure pause.
    fmState.completeResult(gen)
    fmState.onFailure()
    assertTrue(fmState.guard)
    assertFalse(fmState.inFlight)
    assertEquals(PlaybackManager.FmRefillStartResult.Guarded, fmState.tryStart())

    val activeAfterFailure =
      PlaybackManager.hasActiveBackgroundPlaybackWork(
        recoveryInFlight = false,
        pendingPreloadOnly = null,
        fmRefillInFlight = fmState.inFlight,
      )
    assertFalse(activeAfterFailure)
    assertFalse(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_ENDED,
        playWhenReady = false,
        remoteIsPlaying = false,
        hasActiveBackgroundWork = activeAfterFailure,
      ),
    )

    // Reset allows next refill; stale completion clears both guard and inFlight.
    fmState.reset()
    val nextStarted = fmState.tryStart() as PlaybackManager.FmRefillStartResult.Started
    assertTrue(nextStarted.generation > gen)
    fmState.completeStale(nextStarted.generation)
    assertFalse(fmState.guard)
    assertFalse(fmState.inFlight)
  }

  @Test
  fun `initial async resolve keeps foreground notification alive until resolve finishes`() {
    val activeWhileResolving =
      PlaybackManager.hasActiveBackgroundPlaybackWork(
        recoveryInFlight = false,
        pendingPreloadOnly = false,
        fmRefillInFlight = false,
      )
    assertTrue(activeWhileResolving)
    assertFalse(
      PlaybackManager.shouldClearEmptyNotification(
        remoteMode = false,
        hasMediaItem = false,
        currentSource = "",
        remoteTitle = "",
        hasActiveBackgroundWork = activeWhileResolving,
      ),
    )
    assertTrue(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_IDLE,
        playWhenReady = false,
        remoteIsPlaying = false,
        hasActiveBackgroundWork = activeWhileResolving,
      ),
    )

    val activeForPreloadOnly =
      PlaybackManager.hasActiveBackgroundPlaybackWork(
        recoveryInFlight = false,
        pendingPreloadOnly = true,
        fmRefillInFlight = false,
      )
    assertFalse(activeForPreloadOnly)
    assertTrue(
      PlaybackManager.shouldClearEmptyNotification(
        remoteMode = false,
        hasMediaItem = false,
        currentSource = "",
        remoteTitle = "",
        hasActiveBackgroundWork = activeForPreloadOnly,
      ),
    )
  }

  @Test
  fun `pause or becoming noisy during normal fm refill aborts stale callback without locking future refills`() {
    val fmState = PlaybackManager.FmRefillState()
    val started = fmState.tryStart() as PlaybackManager.FmRefillStartResult.Started
    val refillGen = started.generation
    assertTrue(fmState.inFlight)
    // Duplicate NEXT while in-flight coalesces instead of dropping inFlight or leaking generation.
    assertEquals(PlaybackManager.FmRefillStartResult.AlreadyInFlight, fmState.tryStart())
    assertTrue(fmState.inFlight)
    assertEquals(refillGen, fmState.generation)

    // Paused manual NEXT + headphone unplug must still cancel in-flight FM refill.
    assertTrue(
      PlaybackManager.shouldPauseForBecomingNoisy(
        enabled = true,
        receiverMatches = true,
        hasPlayer = true,
        playWhenReady = false,
        playbackState = Player.STATE_ENDED,
        pendingPreloadOnly = null,
        fmRefillPending = fmState.inFlight,
      ),
    )

    // User pauses or headphones disconnect -> pauseInternal cancels in-flight FM refill.
    fmState.cancelOnPause()
    assertFalse(fmState.inFlight)
    assertFalse(fmState.guard)
    assertTrue(
      PlaybackManager.shouldAbortFmRefill(
        refillGen = refillGen,
        currentRefillGen = fmState.generation,
        personalFmMode = true,
        recoveryGen = null,
        tokenMatches = true,
        canContinueRecoveryAdvance = true,
      ),
    )
    assertFalse(
      PlaybackManager.hasActiveBackgroundPlaybackWork(
        recoveryInFlight = false,
        pendingPreloadOnly = null,
        fmRefillInFlight = fmState.inFlight,
      ),
    )

    // Natural FM end -> paused refill -> pressing play again triggers refill resume.
    assertTrue(
      PlaybackManager.shouldTriggerFmRefillOnResume(
        personalFmMode = true,
        remoteMode = false,
        togetherRoomMode = false,
        playbackState = Player.STATE_ENDED,
        fmRefillInFlight = fmState.inFlight,
      ),
    )

    // Later manual FM advance or play can still start a new refill cleanly.
    val nextStarted = fmState.tryStart() as PlaybackManager.FmRefillStartResult.Started
    assertTrue(nextStarted.generation > refillGen)

    // Failure bumps generation to invalidate any older callback while retaining retry guard.
    val beforeFailGen = fmState.generation
    fmState.onFailure()
    assertTrue(fmState.generation > beforeFailGen)
    assertTrue(fmState.guard)
    assertFalse(fmState.inFlight)
    fmState.cancelOnPause()
    assertTrue(fmState.guard)
    assertFalse(fmState.inFlight)
  }

  @Test
  fun `permanent focus loss cancels pending resolve auto play while internal user pause stays scoped`() {
    assertTrue(
      PlaybackManager.shouldCancelPendingResolveOnPlayWhenReadyFalse(
        Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS,
      ),
    )
    assertTrue(
      PlaybackManager.shouldCancelPendingResolveOnPlayWhenReadyFalse(
        Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY,
      ),
    )
    assertTrue(
      PlaybackManager.shouldCancelPendingResolveOnPlayWhenReadyFalse(
        Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE,
      ),
    )
    assertTrue(
      PlaybackManager.shouldCancelPendingResolveOnPlayWhenReadyFalse(
        Player.PLAY_WHEN_READY_CHANGE_REASON_SUPPRESSED_TOO_LONG,
      ),
    )
    assertFalse(
      PlaybackManager.shouldCancelPendingResolveOnPlayWhenReadyFalse(
        Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST,
      ),
    )
  }

  @Test
  fun `notification play pause active state matches toggle semantics across fm refill and deferred play`() {
    assertTrue(
      PlaybackManager.isNotificationPlaybackActive(
        remoteMode = false,
        remoteIsPlaying = false,
        isPlaying = false,
        playWhenReady = false,
        pendingPreloadOnly = null,
        recoveryInFlight = false,
        deferredPlayPending = true,
        fmRefillInFlight = false,
      ),
    )
    assertTrue(
      PlaybackManager.isNotificationPlaybackActive(
        remoteMode = false,
        remoteIsPlaying = false,
        isPlaying = false,
        playWhenReady = false,
        pendingPreloadOnly = null,
        recoveryInFlight = false,
        deferredPlayPending = false,
        fmRefillInFlight = true,
      ),
    )
    assertFalse(
      PlaybackManager.isNotificationPlaybackActive(
        remoteMode = false,
        remoteIsPlaying = false,
        isPlaying = false,
        playWhenReady = false,
        pendingPreloadOnly = true,
        recoveryInFlight = false,
        deferredPlayPending = false,
        fmRefillInFlight = false,
      ),
    )
    assertFalse(
      PlaybackManager.isNotificationPlaybackActive(
        remoteMode = false,
        remoteIsPlaying = false,
        isPlaying = false,
        playWhenReady = false,
        pendingPreloadOnly = null,
        recoveryInFlight = false,
        deferredPlayPending = false,
        fmRefillInFlight = false,
      ),
    )
  }

  @Test
  fun `terminal error while waiting for service attach clears deferred playback`() {
    assertTrue(
      PlaybackManager.shouldClearDeferredOnTerminalPlayerError(
        recoveryInFlight = false,
        remoteMode = false,
        playWhenReady = false,
      ),
    )
    assertTrue(
      PlaybackManager.shouldClearDeferredOnTerminalPlayerError(
        recoveryInFlight = false,
        remoteMode = true,
        playWhenReady = true,
      ),
    )
    assertFalse(
      PlaybackManager.shouldClearDeferredOnTerminalPlayerError(
        recoveryInFlight = true,
        remoteMode = false,
        playWhenReady = false,
      ),
    )
    assertFalse(
      PlaybackManager.shouldClearDeferredOnTerminalPlayerError(
        recoveryInFlight = false,
        remoteMode = false,
        playWhenReady = true,
      ),
    )

    val coordinator = PlaybackManager.DeferredPlaybackCoordinator()
    val snapshot =
      PlaybackManager.PendingDeferredPlayback(
        reason = "load",
        playbackGeneration = 20L,
        trackKey = "netease:5005",
        source = "https://m8.music.126.net/broken.flac",
        resolveToken = 10L,
      )
    coordinator.defer(snapshot)
    if (
      PlaybackManager.shouldClearDeferredOnTerminalPlayerError(
        recoveryInFlight = false,
        remoteMode = false,
        playWhenReady = false,
      )
    ) {
      coordinator.cancel()
    }
    assertNull(
      coordinator.consumeOnServiceAttach(
        currentGeneration = 20L,
        currentTrackKey = "netease:5005",
        currentSource = "https://m8.music.126.net/broken.flac",
        currentResolveToken = 10L,
        remoteMode = false,
        togetherRoomMode = false,
      ),
    )
  }

  @Test
  fun `orphaned resolve callback after recovery fm transition cannot auto play`() {
    // Normal NEXT starts resolving B with token=1; track A fails and advances into FM refill,
    // clearing pendingResolveTarget and bumping token to 2.
    assertTrue(
      PlaybackManager.shouldAcceptPendingResolveCallback(
        callbackToken = 1L,
        currentToken = 1L,
        callbackTargetMatches = true,
      ),
    )
    // Token invalidated by invalidatePendingResolveTarget() -> rejected.
    assertFalse(
      PlaybackManager.shouldAcceptPendingResolveCallback(
        callbackToken = 1L,
        currentToken = 2L,
        callbackTargetMatches = false,
      ),
    )
    // Even if token matched, missing pendingResolveTarget ownership still rejects stale callback.
    assertFalse(
      PlaybackManager.shouldAcceptPendingResolveCallback(
        callbackToken = 1L,
        currentToken = 1L,
        callbackTargetMatches = false,
      ),
    )
  }

  @Test
  fun `fm ended resume waits for in-flight track resolve instead of skipping first refilled track`() {
    assertFalse(
      PlaybackManager.shouldTriggerFmRefillOnResume(
        personalFmMode = true,
        remoteMode = false,
        togetherRoomMode = false,
        playbackState = Player.STATE_ENDED,
        fmRefillInFlight = false,
        hasPendingResolve = true,
      ),
    )
    assertTrue(
      PlaybackManager.shouldTriggerFmRefillOnResume(
        personalFmMode = true,
        remoteMode = false,
        togetherRoomMode = false,
        playbackState = Player.STATE_ENDED,
        fmRefillInFlight = false,
        hasPendingResolve = false,
      ),
    )
    // Normal async resolve from paused state shows active notification icon & keeps FGS alive.
    assertTrue(
      PlaybackManager.isNotificationPlaybackActive(
        remoteMode = false,
        remoteIsPlaying = false,
        isPlaying = false,
        playWhenReady = false,
        pendingPreloadOnly = false,
        recoveryInFlight = false,
        deferredPlayPending = false,
        fmRefillInFlight = false,
      ),
    )
  }

  @Test
  fun `idle player with lingering playWhenReady and no active work releases foreground`() {
    // Covers MediaSession stop() or terminal pre-start error leaving STATE_IDLE + playWhenReady=true.
    assertFalse(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_IDLE,
        playWhenReady = true,
        remoteIsPlaying = false,
        hasActiveBackgroundWork = false,
      ),
    )
    // Active recovery / resolve still holds FGS while IDLE.
    assertTrue(
      PlaybackManager.shouldStayForeground(
        remoteMode = false,
        playbackState = Player.STATE_IDLE,
        playWhenReady = true,
        remoteIsPlaying = false,
        hasActiveBackgroundWork = true,
      ),
    )
  }

  @Test
  fun `together room deferred playback resumes when room mode stays active and cancels on mode change`() {
    val coordinator = PlaybackManager.DeferredPlaybackCoordinator()
    val roomSnapshot =
      PlaybackManager.PendingDeferredPlayback(
        reason = "load",
        playbackGeneration = 12L,
        trackKey = "netease:3003",
        source = "https://m8.music.126.net/room.flac",
        resolveToken = 6L,
        togetherRoomMode = true,
      )

    coordinator.defer(roomSnapshot)
    assertEquals(
      roomSnapshot,
      coordinator.consumeOnServiceAttach(
        currentGeneration = 12L,
        currentTrackKey = "netease:3003",
        currentSource = "https://m8.music.126.net/room.flac",
        currentResolveToken = 6L,
        remoteMode = false,
        togetherRoomMode = true,
      ),
    )

    // Leaving room mode before attach cancels the room-owned deferred play.
    coordinator.defer(roomSnapshot)
    assertNull(
      coordinator.consumeOnServiceAttach(
        currentGeneration = 12L,
        currentTrackKey = "netease:3003",
        currentSource = "https://m8.music.126.net/room.flac",
        currentResolveToken = 6L,
        remoteMode = false,
        togetherRoomMode = false,
      ),
    )
  }

  @Test
  fun `idle seek preserves valid deferred play intent and ignores stale deferred snapshot`() {
    val snapshot =
      PlaybackManager.PendingDeferredPlayback(
        reason = "resume",
        playbackGeneration = 15L,
        trackKey = "netease:4004",
        source = "https://m8.music.126.net/seek.mp3",
        resolveToken = 8L,
        togetherRoomMode = false,
      )

    assertTrue(
      PlaybackManager.shouldPreservePlayIntentOnIdleSeek(
        playWhenReady = false,
        pending = snapshot,
        currentGeneration = 15L,
        currentTrackKey = "netease:4004",
        currentSource = "https://m8.music.126.net/seek.mp3",
        currentResolveToken = 8L,
        remoteMode = false,
        togetherRoomMode = false,
      ),
    )

    assertFalse(
      PlaybackManager.shouldPreservePlayIntentOnIdleSeek(
        playWhenReady = false,
        pending = snapshot,
        currentGeneration = 16L,
        currentTrackKey = "netease:4004",
        currentSource = "https://m8.music.126.net/seek.mp3",
        currentResolveToken = 8L,
        remoteMode = false,
        togetherRoomMode = false,
      ),
    )
  }
}
