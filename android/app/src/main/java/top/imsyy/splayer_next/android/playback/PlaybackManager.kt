package top.imsyy.splayer_next.android.playback

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.res.AssetFileDescriptor
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.media.AudioManager
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.view.KeyEvent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.media.app.NotificationCompat as MediaNotificationCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.cache.ContentMetadata
import androidx.media3.exoplayer.DecoderReuseEvaluation
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.DefaultAudioTrackBufferSizeProvider
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.preload.DefaultPreloadManager
import androidx.media3.exoplayer.source.preload.PreloadException
import androidx.media3.exoplayer.source.preload.PreloadManagerListener
import androidx.media3.exoplayer.source.preload.TargetPreloadStatusControl
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.session.CommandButton
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionCommands
import androidx.media3.session.SessionResult
import com.getcapacitor.JSObject
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.Collections
import java.util.LinkedHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max
import org.json.JSONObject
import top.imsyy.splayer_next.android.MainActivity
import top.imsyy.splayer_next.android.R
import top.imsyy.splayer_next.android.cache.AudioCacheProvider
import top.imsyy.splayer_next.android.cache.AudioPrefetchTtlIndex
import top.imsyy.splayer_next.android.cache.PlaybackBandwidthLimiter
import top.imsyy.splayer_next.android.cache.SongCacheFetcher
import top.imsyy.splayer_next.android.server.ExternalApiBroadcaster

@UnstableApi
class PlaybackManager private constructor(
  context: Context,
) {
  private val appContext: Context = context.applicationContext
  private val mainHandler = Handler(Looper.getMainLooper())
  private val artworkExecutor: ExecutorService = Executors.newSingleThreadExecutor()
  private val networkExecutor: ExecutorService = Executors.newSingleThreadExecutor()
  private val resolveTokenCounter = AtomicLong()
  private val artworkTokenCounter = AtomicLong()
  private val eventLog = PlaybackEventLog()

  /** 单调递增播放代际：每次装载新媒体项递增，绑定 MediaItem.tag 与 JS 事件以防跨曲/预载串台。 */
  private val playbackGenerationCounter = AtomicLong(0L)
  private var currentPlaybackGeneration: Long = 0L
  private val analyticsTimelineWindow = Timeline.Window()

  /** 音频输入格式防串台校验上下文。 */
  internal data class AudioInputFormatGuard(
    val eventMediaPeriodId: Any?,
    val currentMediaPeriodId: Any?,
    val windowIndexMatches: Boolean,
    val eventMediaItemTag: Any?,
    val currentMediaItemTag: Any?,
  )

  /** 队列推进解析策略（用于 resolveAndPlayAsync 与上下文失效后的续跑）。 */
  private data class AdvancePolicy(
    val source: String,
    val forward: Boolean,
    val remainAttempts: Int,
    val recoveryGen: Long? = null,
  )

  /** 在途异步解析任务状态（仅播放线程访问）：供实时 play/pause 意图改写与上下文失效续跑。 */
  private sealed class PendingResolveTarget {
    abstract val token: Long
    abstract val queueIndex: Int
    abstract val trackKey: String
    abstract var preloadOnly: Boolean

    class PlayIndex(
      override val token: Long,
      override val queueIndex: Int,
      override val trackKey: String,
      val positionMs: Long,
      override var preloadOnly: Boolean,
    ) : PendingResolveTarget()

    class Advance(
      override val token: Long,
      override val queueIndex: Int,
      override val trackKey: String,
      val policy: AdvancePolicy,
      override var preloadOnly: Boolean = false,
    ) : PendingResolveTarget()
  }

  private var pendingResolveTarget: PendingResolveTarget? = null

  /**
   * 播放专用线程：ExoPlayer、MediaSession 与 DefaultPreloadManager 的统一 application looper。
   * media3 要求 player 访问线程与 preload looper 一致且禁止主线程，所有引擎交互经
   * [runOnPlaybackThread] 收口；跨线程调用方使用 [onPlaybackThread] 同步等待。
   */
  private val playbackThread =
    HandlerThread("SPlayerPlayback", Process.THREAD_PRIORITY_AUDIO).apply { start() }
  private val playbackHandler = Handler(playbackThread.looper)

  /** 下一曲预加载项（官方 DefaultPreloadManager 模式），随切歌增删。 */
  private var preloadManager: DefaultPreloadManager? = null

  /** 预加载目标：候选曲目一律预载开头 10s 数据（SourcePreloadControl 按此停止续载）。 */
  private val preloadTargetStatusControl: TargetPreloadStatusControl<Int, DefaultPreloadManager.PreloadStatus> =
    object : TargetPreloadStatusControl<Int, DefaultPreloadManager.PreloadStatus> {
      override fun getTargetPreloadStatus(rankingData: Int): DefaultPreloadManager.PreloadStatus =
        DefaultPreloadManager.PreloadStatus.specifiedRangeLoaded(0L, PRELOAD_RANGE_US)
    }

  /** 预加载中的下一曲 MediaItem、URL 与预分配代际（仅播放线程访问）；URL 是起播复用的命中键。 */
  private var preloadedNextItem: MediaItem? = null
  private var preloadedNextUrl: String? = null
  private var preloadedNextGeneration: Long = 0L

  /** 播放线程之外的线程读取进度/状态时使用的快照（250ms tick 与各 emit 点维持）。 */
  @Volatile
  private var cachedDurationMs: Long = 0

  @Volatile
  private var cachedIsPlaying = false

  @Volatile
  private var cachedIsBuffering = false

  @Volatile
  private var cachedPlaybackRate = 1f

  private var player: ExoPlayer? = null
  private var sessionPlayer: Player? = null
  var session: MediaSession? = null
    private set

  @Volatile
  private var service: PlaybackService? = null

  @Volatile
  private var serviceStarted = false

  private var foregroundActive = false
  private var serviceStartRequestedAtMs = 0L
  private var pendingForegroundDetachRunnable: Runnable? = null
  private val deferredPlayback = DeferredPlaybackCoordinator()

  @Volatile
  private var plugin: AndroidNativePlaybackPlugin? = null

  /**
   * WebView 是否前台可见（由插件 handleOnPause/handleOnResume 上报）。
   * 高频事件（FFT/progress）对隐藏窗口静默，恢复后下一帧自愈，无需重同步。
   */
  @Volatile
  private var webViewVisible = true
  private var coverBitmap: Bitmap? = null
  private var coverArtworkBytes: ByteArray? = null
  private var notificationIconTypeface: Typeface? = null

  @Volatile
  private var currentSource = ""

  @Volatile
  private var apiBaseUrl = ""

  @Volatile
  private var cookie = ""

  @Volatile
  private var songLevel = "exhigh"

  @Volatile
  private var disableAiAudio = false

  @Volatile
  private var playSongDemo = false

  @Volatile
  private var pendingPromotionRunnable: Runnable? = null
  private val urlResolver = PlaybackUrlResolver(appContext)
  private val songCacheExecutor: ExecutorService = Executors.newSingleThreadExecutor()
  private val fmFetcher = FmFetcher()

  @Volatile
  private var currentMetadata = TrackMetadata()

  private var nativeRecoveryTrackKey = ""
  private var nativeRecoveryAttempts = 0

  /**
   * 播放中途自愈与兜底恢复状态（仅在播放线程访问）。
   * - recoveryGeneration 统一保护在途的 URL 刷新、错误重解析与兜底切歌；暂停/停止/seek/换曲递增即作废
   * - trackStartedPlaying 标记本轮装载是否已实际出声，起播阶段终局失败不触发兜底切歌
   */
  private var recoveryGeneration: Long = 0L
  private var trackStartedPlaying: Boolean = false
  private var recoveryInFlight: Boolean = false
  private var fallbackReloadDone: Boolean = false
  private var failedOfficialUrl: String? = null
  private var urlExpireRetriedTrackKey: String = ""
  private var urlExpireRetried: Boolean = false
  private var urlExpireRecoveredAtMs: Long = 0L

  /** 被暂停打断的过期刷新上下文：后台迟到的新链接可暂存复用，未返回时可在用户恢复播放后续跑同一轮刷新 */
  private class InterruptedExpireRecovery(
    val trackKey: String,
    val track: PlaybackQueue.Track,
    val expiredUrl: String,
    var positionMs: Long,
    val expireCode: Int,
    val errorCode: Int,
    val errorMessage: String?,
    var freshUrl: String? = null,
  )

  private var inFlightExpireRecovery: InterruptedExpireRecovery? = null
  private var pausedExpireRecovery: InterruptedExpireRecovery? = null
  private val playbackQueue = PlaybackQueue()

  @Volatile
  private var controllerEnabled = true

  /** 车机歌词状态：时间轴、当前行与开关，锁屏时由原生按 ExoPlayer 位置自行推进 */
  private val carLyricState = CarBluetoothLyricState()
  private val carLyricExecutor: ExecutorService =
    Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, "SPlayerCarLyric").apply { isDaemon = true }
    }

  @Volatile
  private var desktopLyricButtonEnabled = false

  @Volatile
  private var desktopLyricEnabled = false

  /** 应用是否处于前台；灵动岛悬浮窗仅在后台展示 */
  @Volatile
  private var appInForeground = false

  @Volatile
  private var allowMixWithOthers = false
  private var allowMixPrefSynced = false

  @Volatile
  private var pauseOnDeviceSwitch = true
  private var audioBecomingNoisyReceiver: BroadcastReceiver? = null

  @Volatile
  private var canSkipPrevious = true

  @Volatile
  private var personalFmMode = false

  @Volatile
  private var liked = false
  private var collapsed = false
  private var favoriteRequestInFlight = false

  /** FM 已播 songId 去重集合（容量有限），播种自 JS 上下文，自播追加。 */
  private val fmPlayedSongIds = LinkedHashSet<Long>()

  /** FM 续池状态：拆分防无限重试护栏与真实在途请求状态，避免失败后误占前台服务。 */
  private val fmRefillState = FmRefillState()

  /** 僵死自救标记：每首歌只允许重建播放链一次，避免僵死循环。 */
  private var stuckRebuildDone = false

  /**
   * 预载待记标记：冷启动预载的曲目未被计入播放历史（预载不算播放），
   * 等它真正出声后补记，覆盖通知栏 / 耳机 / 前端等所有起播入口。
   */
  private var pendingHistorySongId = 0L

  /** 延迟歌曲缓存下载的调度句柄，切歌时取消。 */
  private var pendingSongCacheRunnable: Runnable? = null

  /** 预载但尚未触发落盘缓存的曲目（暂停态切音质 / 冷启动预载），待真正出声后补调 scheduleSongCacheDownload。 */
  private var pendingSongCacheTrack: PlaybackQueue.Track? = null

  @Volatile
  private var songCacheEnabled = false

  private var pendingSeekPositionMs = C.TIME_UNSET
  private var pendingSeekDeadlineMs = 0L

  @Volatile
  private var lastKnownPositionMs = 0L

  /**
   * 上一次写 lastKnownPositionMs 时的系统单调时钟锚点（nanoTime）。
   * 供播放线程外的歌词时钟（getLyricPositionMs）在 250ms tick 间隙做本地平滑插值，
   * 保证主播放器逐词扫光等像素级动画拿到的是连续时间而不是阶梯快照。
   */
  @Volatile
  private var lastKnownPositionAnchorNano = 0L

  private var durationCalibratedForSource = ""

  @Volatile
  private var dynamicIslandService: DynamicIslandService? = null
  private var bufferedLrcJson: String? = null
  private var bufferedYrcJson: String? = null
  private var bufferedLyricConfig: org.json.JSONObject? = null
  private var bufferedSongName: String? = null
  private var bufferedArtist: String? = null
  private var bufferedCoverBitmap: Bitmap? = null
  private var bufferedTimeMs: Long = 0L
  private var bufferedPlaying: Boolean = false

  @Volatile
  private var mainLyricClockListener: (() -> Unit)? = null

  @Volatile
  private var remoteMode = false

  /**
   * 一起听房间模式：播放权威在房间状态机。
   *
   * 歌曲播完不自治切歌（改为上抛 ended 交由房间决定下一首）；通知栏、耳机与系统媒体控件的
   * 播放/暂停/切歌/跳转一律上送 JS 走房间指令，避免本机操作绕过房间同步。
   */
  @Volatile
  private var togetherRoomMode = false

  @Volatile
  private var remoteIsPlaying = false

  @Volatile
  private var remotePositionMs = 0L

  @Volatile
  private var remoteDurationMs = 0L

  @Volatile
  private var remoteAnchorNano = System.nanoTime()
  private var remoteWakeLock: PowerManager.WakeLock? = null

  private val fftAudioProcessor = FftAudioProcessor()
  private val eqAudioProcessor = EqualizerAudioProcessor()
  private var visualizerRequested = false

  private val nextSessionCommand = SessionCommand(PlaybackConstants.ACTION_NEXT, Bundle.EMPTY)
  private val previousSessionCommand = SessionCommand(PlaybackConstants.ACTION_PREVIOUS, Bundle.EMPTY)
  private val favoriteSessionCommand = SessionCommand(PlaybackConstants.ACTION_FAVORITE, Bundle.EMPTY)
  private val desktopLyricSessionCommand = SessionCommand(PlaybackConstants.ACTION_DESKTOP_LYRIC, Bundle.EMPTY)

  private val contentMimeCache: MutableMap<String, String> =
    Collections.synchronizedMap(
      object : LinkedHashMap<String, String>(CONTENT_MIME_CACHE_MAX_SIZE, 0.75f, true) {
        override fun removeEldestEntry(eldest: Map.Entry<String, String>): Boolean = size > CONTENT_MIME_CACHE_MAX_SIZE
      },
    )

  /**
   * Android 端禁明文；服务商封面链接偶尔仍是 http，这里统一升到 https。
   */
  private fun normalizeMediaUrl(url: String?): String? {
    if (url.isNullOrBlank()) return url
    return try {
      val parsed = Uri.parse(url)
      val host = parsed.host ?: return url
      if (parsed.scheme.equals("http", ignoreCase = true) && host.endsWith(".music.126.net")) {
        parsed
          .buildUpon()
          .scheme("https")
          .build()
          .toString()
      } else {
        url
      }
    } catch (_: Exception) {
      url
    }
  }

  private val mediaSessionCallback =
    object : MediaSession.Callback {
      override fun onConnect(
        session: MediaSession,
        controller: MediaSession.ControllerInfo,
      ): MediaSession.ConnectionResult =
        MediaSession.ConnectionResult
          .AcceptedResultBuilder(session)
          .setAvailableSessionCommands(buildAvailableSessionCommands())
          .setAvailablePlayerCommands(buildAvailablePlayerCommands())
          .setCustomLayout(buildCustomLayout())
          .setMediaButtonPreferences(buildMediaButtonPreferences())
          .setSessionActivity(buildContentIntent())
          .build()

      @Deprecated("兼容 Media3 现有回调接口")
      @Suppress("DEPRECATION")
      override fun onPlayerCommandRequest(
        session: MediaSession,
        controller: MediaSession.ControllerInfo,
        playerCommand: Int,
      ): Int =
        when (playerCommand) {
          Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM -> {
            handleSessionAction(PlaybackConstants.ACTION_NEXT)
            SessionResult.RESULT_INFO_SKIPPED
          }
          Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> {
            handleSessionAction(PlaybackConstants.ACTION_PREVIOUS)
            SessionResult.RESULT_INFO_SKIPPED
          }
          else -> super.onPlayerCommandRequest(session, controller, playerCommand)
        }

      override fun onCustomCommand(
        session: MediaSession,
        controller: MediaSession.ControllerInfo,
        customCommand: SessionCommand,
        args: Bundle,
      ): ListenableFuture<SessionResult> = Futures.immediateFuture(handleCustomCommand(customCommand))

      override fun onMediaButtonEvent(
        session: MediaSession,
        controller: MediaSession.ControllerInfo,
        intent: Intent,
      ): Boolean {
        val keyEvent = extractKeyEvent(intent)
        if (keyEvent == null || keyEvent.action != KeyEvent.ACTION_DOWN) {
          return false
        }

        return when (keyEvent.keyCode) {
          KeyEvent.KEYCODE_MEDIA_NEXT -> handleSessionAction(PlaybackConstants.ACTION_NEXT)
          KeyEvent.KEYCODE_MEDIA_PREVIOUS -> handleSessionAction(PlaybackConstants.ACTION_PREVIOUS)
          KeyEvent.KEYCODE_MEDIA_PLAY -> {
            if (togetherRoomMode) {
              emitCustomAction("play", null, null, null, null, true, null)
            } else {
              play()
            }
            true
          }
          KeyEvent.KEYCODE_MEDIA_PAUSE -> {
            eventLog.record("mediaButtonPause")
            if (togetherRoomMode) {
              emitCustomAction("pause", null, null, null, null, true, null)
            } else {
              pause()
            }
            true
          }
          KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> {
            handleNotificationAction(PlaybackConstants.ACTION_TOGGLE_PLAYBACK)
            true
          }
          else -> false
        }
      }
    }

  /**
   * 诊断：播放位置停滞检测。位置连续 STALL_DIAG_MS 未推进即记录现场状态，
   * 用于定位「播放中途卡顿」的成因（缓冲不足 / 播放器状态异常 / 网络抢占）。
   */
  private var lastDiagPositionMs = -1L
  private var lastDiagProgressAt = 0L
  private var lastStallLogAt = 0L

  /** 音频输出诊断：AudioTrack 缓冲参数与运行期 underrun 统计（均在播放线程更新）。 */
  private var audioTrackBufferSizeBytes = 0
  private var audioTrackSampleRate = 0
  private var audioUnderrunCount = 0
  private var lastAudioUnderrunAtMs = 0L
  private val stallDiagRunnable =
    object : Runnable {
      override fun run() {
        val p = player
        if (p != null && p.isPlaying) {
          val pos = max(0L, p.currentPosition)
          val now = System.currentTimeMillis()
          if (lastDiagPositionMs < 0) {
            lastDiagPositionMs = pos
            lastDiagProgressAt = now
            lastStallLogAt = now
          } else if (pos != lastDiagPositionMs) {
            lastDiagPositionMs = pos
            lastDiagProgressAt = now
            lastStallLogAt = now
            // 位置真正推进过安全距离后才清空管道重建计数，避免弱网补一点就清零、允许无限重建
            if (bufferingRecoveryAnchorMs >= 0L &&
              pos - bufferingRecoveryAnchorMs >= BUFFERING_RECOVERY_RESET_MS
            ) {
              bufferingRecoveries = 0
              bufferingRecoveryAnchorMs = -1L
              stallErrorEmitted = false
            }
          } else {
            if (now - lastStallLogAt >= STALL_DIAG_MS) {
              val host = sanitizeHostForLog(currentSource)
              Log.w(
                TAG,
                "stall diag: pos=$pos state=${p.playbackState} " +
                  "buffered=${p.bufferedPercentage} loading=${p.totalBufferedDuration} " +
                  "host=$host playWhenReady=${p.playWhenReady} " +
                  "suppressors=${p.playbackSuppressionReason}",
              )
              lastStallLogAt = now
            }
            // 播放态（非 BUFFERING）但位置长久不推进：解码/音频输出或连接半死，同样重建管道自救
            if (now - lastDiagProgressAt >= PLAYBACK_STALL_REBUILD_MS) {
              if (bufferingRecoveries >= BUFFERING_MAX_RECOVERIES) {
                if (!stallErrorEmitted) {
                  stallErrorEmitted = true
                  clearSecondaryLoadsForRecovery()
                  Log.w(TAG, "playback stall watchdog exhausted, emit error")
                  handlePlaybackFailure(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "playback stalled")
                }
              } else {
                rebuildPlaybackPipeline("playback stalled")
              }
              lastDiagProgressAt = now
              lastDiagPositionMs = max(0L, p.currentPosition)
            }
          }
        } else {
          lastDiagPositionMs = -1L
        }
        playbackHandler.postDelayed(this, STALL_DIAG_INTERVAL_MS)
      }
    }

  private val progressRunnable =
    object : Runnable {
      override fun run() {
        val p = player
        if (p != null) {
          // 播放缓冲低于安全水位时后台下载/预取同样让路，避免与播放流抢占带宽
          PlaybackBandwidthLimiter.setPlaybackBuffering(
            p.playbackState == Player.STATE_BUFFERING ||
              (p.isPlaying && p.totalBufferedDuration < PREFETCH_BUFFER_GUARD_MS),
          )
          if (p.isPlaying) {
            emitProgressChanged()
            refreshCarBluetoothLyric()
          }
        }
        if (p != null && p.currentMediaItem != null) {
          playbackHandler.postDelayed(this, 250L)
        }
      }
    }

  /**
   * BUFFERING / 播放停滞看门狗：涓流、半死连接或输出停摆下 ExoPlayer 永不报错会永久卡住，这里限时兜底。
   * 超时先按当前 URL 重建播放管道（断开旧连接重新拉流），仍无恢复则上抛 error 走既有恢复链。
   */
  private var bufferingRecoveries = 0

  /** 最近一次管道重建时的位置；位置推进超过重置距离后才清零重建计数。 */
  private var bufferingRecoveryAnchorMs = -1L
  private var stallErrorEmitted = false

  /** 清掉非当前播放流的次要加载通道，避免重建/恢复时继续抢占带宽与并发连接。 */
  private fun clearSecondaryLoadsForRecovery() {
    cancelPromotion()
    AudioCacheProvider.cancelFullDownload()
    cancelSongCacheDownload()
    releaseNextTrackPreload()
  }

  /**
   * 就地按当前 URL 重建播放链并回到原位置。
   * ExoPlayer 在 STATE_BUFFERING 下 prepare() 是空操作（仅 STATE_IDLE 生效），
   * 必须重设媒体项才能真正断开僵死连接、重新拉流。
   * @param reason 触发原因（写入诊断日志）
   * @return 重建动作是否已下发
   */
  private fun rebuildPlaybackPipeline(reason: String): Boolean {
    val p = player ?: return false
    val source = currentSource
    if (source.isEmpty()) return false
    bufferingRecoveries++
    val positionMs = max(0L, p.currentPosition)
    bufferingRecoveryAnchorMs = positionMs
    Log.w(
      TAG,
      "pipeline rebuild($reason) attempt=$bufferingRecoveries pos=$positionMs " +
        "state=${p.playbackState} buffered=${p.totalBufferedDuration} " +
        "host=${sanitizeHostForLog(source)}",
    )
    clearSecondaryLoadsForRecovery()
    val startAction = prepareForegroundForPlaybackStart()
    if (startAction == PlaybackStartAction.ABORT_BLOCKED) {
      p.pause()
      updateNotification()
      emitPlaybackState(true)
      return false
    }
    return try {
      if (startAction == PlaybackStartAction.DEFER_UNTIL_SERVICE_ATTACH) {
        p.pause()
      }
      p.setMediaItem(buildMediaItem(source, currentMetadata, ensureActivePlaybackGeneration()))
      p.prepare()
      if (positionMs > 0L) {
        p.seekTo(positionMs)
        beginPendingSeek(positionMs)
      }
      if (startAction == PlaybackStartAction.PLAY_NOW) {
        p.play()
      } else {
        deferPlaybackStartUntilServiceAttach("pipelineRebuild")
      }
      updateNotification()
      emitPlaybackState(true)
      true
    } catch (e: Exception) {
      Log.w(TAG, "pipeline rebuild failed", e)
      false
    }
  }

  private val bufferingWatchdogRunnable =
    object : Runnable {
      override fun run() {
        val p = player
        if (p == null || p.playbackState != Player.STATE_BUFFERING) return
        // 暂停后停在 BUFFERING 属正常态，不触发自救；恢复播放后继续计时
        if (!p.playWhenReady) {
          startBufferingWatchdog()
          return
        }
        if (bufferingRecoveries >= BUFFERING_MAX_RECOVERIES) {
          cancelBufferingWatchdog()
          clearSecondaryLoadsForRecovery()
          Log.w(TAG, "buffering watchdog exhausted, emit error")
          handlePlaybackFailure(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "buffering timeout")
          return
        }
        if (rebuildPlaybackPipeline("buffering timeout")) {
          startBufferingWatchdog()
        }
      }
    }

  private fun startBufferingWatchdog() {
    playbackHandler.removeCallbacks(bufferingWatchdogRunnable)
    playbackHandler.postDelayed(bufferingWatchdogRunnable, BUFFERING_WATCHDOG_TIMEOUT_MS)
  }

  private fun cancelBufferingWatchdog() {
    playbackHandler.removeCallbacks(bufferingWatchdogRunnable)
  }

  init {
    try {
      val prefs = appContext.getSharedPreferences("${appContext.packageName}_preferences", Context.MODE_PRIVATE)
      pauseOnDeviceSwitch = readPauseOnDeviceSwitchPref(prefs)
      allowMixWithOthers = readAllowMixWithOthersPref(prefs)
    } catch (_: Exception) {
      pauseOnDeviceSwitch = true
      allowMixWithOthers = false
    }
    AudioCacheProvider.setDiagnosticListener { tag, message ->
      playbackHandler.post { emitDiagnosticLog(tag, message) }
    }
  }

  internal enum class ForegroundStartStatus {
    READY,
    STARTING,
    BLOCKED,
  }

  internal enum class PlaybackStartAction {
    PLAY_NOW,
    DEFER_UNTIL_SERVICE_ATTACH,
    ABORT_BLOCKED,
  }

  internal data class PendingDeferredPlayback(
    val reason: String,
    val playbackGeneration: Long,
    val trackKey: String,
    val source: String,
    val resolveToken: Long,
    val togetherRoomMode: Boolean = false,
  )

  internal class DeferredPlaybackCoordinator {
    var pending: PendingDeferredPlayback? = null
      private set

    fun isPending(): Boolean = pending != null

    fun cancel() {
      pending = null
    }

    fun defer(snapshot: PendingDeferredPlayback) {
      pending = snapshot
    }

    fun consumeOnServiceAttach(
      currentGeneration: Long,
      currentTrackKey: String,
      currentSource: String,
      currentResolveToken: Long,
      remoteMode: Boolean,
      togetherRoomMode: Boolean,
    ): PendingDeferredPlayback? {
      val candidate = pending
      pending = null
      val valid =
        shouldExecuteDeferredPlayback(
          pending = candidate,
          currentGeneration = currentGeneration,
          currentTrackKey = currentTrackKey,
          currentSource = currentSource,
          currentResolveToken = currentResolveToken,
          remoteMode = remoteMode,
          togetherRoomMode = togetherRoomMode,
        )
      return if (valid) candidate else null
    }
  }

  internal sealed class FmRefillStartResult {
    data class Started(
      val generation: Long,
    ) : FmRefillStartResult()

    object AlreadyInFlight : FmRefillStartResult()

    object Guarded : FmRefillStartResult()
  }

  internal class FmRefillState {
    var guard: Boolean = false
      private set

    var inFlight: Boolean = false
      private set

    var generation: Long = 0L
      private set

    fun tryStart(): FmRefillStartResult {
      if (inFlight) return FmRefillStartResult.AlreadyInFlight
      if (guard) return FmRefillStartResult.Guarded
      guard = true
      inFlight = true
      generation++
      return FmRefillStartResult.Started(generation)
    }

    fun completeStale(refillGen: Long) {
      if (refillGen == generation) {
        guard = false
        inFlight = false
      }
    }

    fun completeResult(refillGen: Long) {
      if (refillGen == generation) {
        inFlight = false
      }
    }

    /** 失败终局：释放 inFlight 并递增代际作废任何旧回调，同时保留 guard 防止无限续池死循环。 */
    fun onFailure() {
      inFlight = false
      generation++
    }

    /** 暂停/拔耳机/失焦时作废在途普通 FM 续池，防止回调后自动出声，且不锁死后续手动续播。 */
    fun cancelOnPause() {
      if (inFlight) {
        guard = false
        inFlight = false
        generation++
      }
    }

    fun reset() {
      guard = false
      inFlight = false
      generation++
    }
  }

  companion object {
    private const val TAG = "PlaybackManager"
    private const val PREF_PAUSE_ON_DEVICE_SWITCH = "pauseOnDeviceSwitch"
    private const val PREF_ALLOW_MIX_WITH_OTHERS = "allowMixWithOthers"
    private const val NOTIFICATION_ICON_FONT_ASSET = "iconfont_notification.ttf"
    private const val ICON_GLYPH_LYRIC = "\uE600"
    private const val ICON_GLYPH_FAVORITE_FILLED = "\uE601"
    private const val ICON_GLYPH_FAVORITE_OUTLINE = "\uE60A"
    private const val ICON_GLYPH_PREVIOUS = "\uE63C"
    private const val ICON_GLYPH_PLAY = "\uE63D"
    private const val ICON_GLYPH_NEXT = "\uE63E"
    private const val ICON_GLYPH_PAUSE = "\uE65F"
    private const val FAVORITE_REQUEST_MAX_ATTEMPTS = 3
    private const val FAVORITE_REQUEST_RETRY_DELAY_MS = 350L
    private const val SEEK_STATE_GRACE_MS = 4000L
    private const val STALL_DIAG_INTERVAL_MS = 500L
    private const val STALL_DIAG_MS = 2500L
    private const val CONTENT_MIME_CACHE_MAX_SIZE = 1024
    private const val PROMOTE_AFTER_MS = 10_000L
    private const val NATIVE_ERROR_RECOVERY_MAX_ATTEMPTS = 2

    /** 暂停后保留前台服务的宽限期，避免后台短暂停顿立即降级后再起播触发 FGS 启动限制。 */
    private const val FGS_DETACH_DELAY_MS = 60_000L

    /** 重复触发 startForegroundService 的去重窗口（Service 尚未完成 onCreate 期间避免连发启动请求）。 */
    private const val FGS_START_DEDUPE_MS = 3_000L

    /** 同一曲目 URL 过期自愈恢复出声并间隔满该时长后，允许再次刷新（防紧密 403 死循环，同时支持长暂停后恢复）。 */
    private const val URL_EXPIRE_REARM_MS = 60_000L

    /** 连续 BUFFERING 超过此时长视为 stall，重建播放管道自救。 */
    private const val BUFFERING_WATCHDOG_TIMEOUT_MS = 10_000L

    /** 看门狗连续自救上限；耗尽后上抛 error，由前端复位加载态并提示。 */
    private const val BUFFERING_MAX_RECOVERIES = 2

    /** 重建后位置推进达到该距离才清零自救计数，避免弱网下无限重建或误伤后续真正的新卡顿。 */
    private const val BUFFERING_RECOVERY_RESET_MS = 10_000L

    /** 播放态（非 BUFFERING）位置停滞超过此时长同样按重建管道自救。 */
    private const val PLAYBACK_STALL_REBUILD_MS = 5_000L

    /** 播放缓冲低于该水位时暂停后台预取/缓存下载，给播放流让出带宽。 */
    private const val PREFETCH_BUFFER_GUARD_MS = 15_000L

    /** ExoPlayer 默认 LoadControl 参数：弱网下缩短起播与欠流后的无声等待。 */
    private const val LOAD_CONTROL_MIN_BUFFER_MS = 30_000
    private const val LOAD_CONTROL_MAX_BUFFER_MS = 50_000
    private const val LOAD_CONTROL_BUFFER_FOR_PLAYBACK_MS = 1_500
    private const val LOAD_CONTROL_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS = 3_000

    /**
     * AudioTrack PCM 缓冲时长（微秒）。
     * Media3 默认按 min(750ms, max(250ms, 4 × 设备最小缓冲)) 取值，在原生 burst 很小
     * （如 framesPerBuffer=144）的设备上会落到 250ms 下限；高负载下偶发 micro-underrun
     * 会被 AudioTrack#getUnderrunCount() 捕获并使音频渲染器短暂未就绪，表现为偶发顿挫。
     * 真机日志出现过 1s 缓冲下 sinceLastFeed≈1.2s 的 underrun（息屏降频 / 切歌 CPU 尖峰
     * 都会拉长喂数间隔），故把下限抬到 2.5s、上限 5s：音乐场景暂停 / 切歌都会 flush，
     * 增大缓冲只增加内存（2.5s≈440KB），不引入可感知延迟。
     */
    private const val AUDIO_TRACK_MIN_BUFFER_US = 2_500_000
    private const val AUDIO_TRACK_MAX_BUFFER_US = 5_000_000
    private const val AUDIO_TRACK_BUFFER_MULTIPLIER = 8

    internal fun readPauseOnDeviceSwitchPref(prefs: SharedPreferences): Boolean = prefs.getBoolean(PREF_PAUSE_ON_DEVICE_SWITCH, true)

    internal fun writePauseOnDeviceSwitchPref(
      prefs: SharedPreferences,
      enabled: Boolean,
    ) {
      prefs.edit().putBoolean(PREF_PAUSE_ON_DEVICE_SWITCH, enabled).apply()
    }

    internal fun readAllowMixWithOthersPref(prefs: SharedPreferences): Boolean = prefs.getBoolean(PREF_ALLOW_MIX_WITH_OTHERS, false)

    internal fun writeAllowMixWithOthersPref(
      prefs: SharedPreferences,
      allow: Boolean,
    ) {
      prefs.edit().putBoolean(PREF_ALLOW_MIX_WITH_OTHERS, allow).apply()
    }

    internal fun isStaleMetadataGeneration(
      metadataGeneration: Long,
      currentGeneration: Long,
    ): Boolean =
      metadataGeneration > 0L &&
        currentGeneration > 0L &&
        metadataGeneration < currentGeneration

    internal fun resolvePlaybackStartAction(
      foregroundStatus: ForegroundStartStatus,
      appInForeground: Boolean,
      allowMixWithOthers: Boolean,
    ): PlaybackStartAction =
      when (foregroundStatus) {
        ForegroundStartStatus.READY -> PlaybackStartAction.PLAY_NOW
        ForegroundStartStatus.STARTING ->
          if (appInForeground || allowMixWithOthers) {
            PlaybackStartAction.PLAY_NOW
          } else {
            PlaybackStartAction.DEFER_UNTIL_SERVICE_ATTACH
          }
        ForegroundStartStatus.BLOCKED ->
          if (appInForeground || allowMixWithOthers) {
            PlaybackStartAction.PLAY_NOW
          } else {
            PlaybackStartAction.ABORT_BLOCKED
          }
      }

    internal fun shouldExecuteDeferredPlayback(
      pending: PendingDeferredPlayback?,
      currentGeneration: Long,
      currentTrackKey: String,
      currentSource: String,
      currentResolveToken: Long,
      remoteMode: Boolean,
      togetherRoomMode: Boolean,
    ): Boolean {
      if (pending == null || remoteMode) return false
      return pending.togetherRoomMode == togetherRoomMode &&
        pending.playbackGeneration == currentGeneration &&
        pending.trackKey == currentTrackKey &&
        pending.source == currentSource &&
        pending.resolveToken == currentResolveToken
    }

    internal fun shouldPreservePlayIntentOnIdleSeek(
      playWhenReady: Boolean,
      pending: PendingDeferredPlayback?,
      currentGeneration: Long,
      currentTrackKey: String,
      currentSource: String,
      currentResolveToken: Long,
      remoteMode: Boolean,
      togetherRoomMode: Boolean,
    ): Boolean =
      playWhenReady ||
        shouldExecuteDeferredPlayback(
          pending = pending,
          currentGeneration = currentGeneration,
          currentTrackKey = currentTrackKey,
          currentSource = currentSource,
          currentResolveToken = currentResolveToken,
          remoteMode = remoteMode,
          togetherRoomMode = togetherRoomMode,
        )

    internal fun hasActiveBackgroundPlaybackWork(
      recoveryInFlight: Boolean,
      pendingPreloadOnly: Boolean?,
      fmRefillInFlight: Boolean,
      deferredPlayPending: Boolean = false,
    ): Boolean = recoveryInFlight || pendingPreloadOnly == false || fmRefillInFlight || deferredPlayPending

    internal fun shouldClearEmptyNotification(
      remoteMode: Boolean,
      hasMediaItem: Boolean,
      currentSource: String,
      remoteTitle: String,
      hasActiveBackgroundWork: Boolean,
    ): Boolean =
      if (!remoteMode) {
        !hasMediaItem && currentSource.isEmpty() && !hasActiveBackgroundWork
      } else {
        remoteTitle.isEmpty() && currentSource.isEmpty()
      }

    internal fun shouldStayForeground(
      remoteMode: Boolean,
      playbackState: Int,
      playWhenReady: Boolean,
      remoteIsPlaying: Boolean,
      hasActiveBackgroundWork: Boolean = false,
    ): Boolean {
      if (remoteMode) return remoteIsPlaying
      if (hasActiveBackgroundWork) return true
      if (!playWhenReady) return false
      return playbackState == Player.STATE_READY || playbackState == Player.STATE_BUFFERING
    }

    internal fun shouldRebuildIdlePlayerOnResume(
      playbackState: Int,
      currentSource: String,
      recoveryInFlight: Boolean,
    ): Boolean = !recoveryInFlight && playbackState == Player.STATE_IDLE && currentSource.isNotEmpty()

    internal fun shouldAllowUrlExpireRetry(
      urlExpireRetried: Boolean,
      sameTrack: Boolean,
      recoveredAtMs: Long,
      nowElapsedMs: Long,
      rearmIntervalMs: Long = URL_EXPIRE_REARM_MS,
    ): Boolean {
      if (!urlExpireRetried || !sameTrack) return true
      return recoveredAtMs > 0L && nowElapsedMs - recoveredAtMs >= rearmIntervalMs
    }

    internal fun shouldCancelPendingResolveOnPlayWhenReadyFalse(reason: Int): Boolean =
      reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS ||
        reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY ||
        reason == Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE ||
        reason == Player.PLAY_WHEN_READY_CHANGE_REASON_SUPPRESSED_TOO_LONG

    internal fun shouldTriggerFmRefillOnResume(
      personalFmMode: Boolean,
      remoteMode: Boolean,
      togetherRoomMode: Boolean,
      playbackState: Int,
      fmRefillInFlight: Boolean,
      hasPendingResolve: Boolean = false,
    ): Boolean =
      personalFmMode &&
        !remoteMode &&
        !togetherRoomMode &&
        playbackState == Player.STATE_ENDED &&
        !fmRefillInFlight &&
        !hasPendingResolve

    internal fun shouldAcceptPendingResolveCallback(
      callbackToken: Long,
      currentToken: Long,
      callbackTargetMatches: Boolean,
    ): Boolean = callbackToken == currentToken && callbackTargetMatches

    internal fun shouldClearDeferredOnTerminalPlayerError(
      recoveryInFlight: Boolean,
      remoteMode: Boolean,
      playWhenReady: Boolean,
    ): Boolean = !recoveryInFlight && (remoteMode || !playWhenReady)

    internal fun isNotificationPlaybackActive(
      remoteMode: Boolean,
      remoteIsPlaying: Boolean,
      isPlaying: Boolean,
      playWhenReady: Boolean,
      pendingPreloadOnly: Boolean?,
      recoveryInFlight: Boolean,
      deferredPlayPending: Boolean,
      fmRefillInFlight: Boolean,
    ): Boolean {
      if (remoteMode) return remoteIsPlaying
      if (pendingPreloadOnly != null) return !pendingPreloadOnly
      return isPlaying || (recoveryInFlight && playWhenReady) || deferredPlayPending || fmRefillInFlight
    }

    internal fun shouldPauseForBecomingNoisy(
      enabled: Boolean,
      receiverMatches: Boolean,
      hasPlayer: Boolean,
      playWhenReady: Boolean,
      playbackState: Int,
      pendingPreloadOnly: Boolean?,
      recovering: Boolean = false,
      fmRefillPending: Boolean = false,
      deferredPlayPending: Boolean = false,
    ): Boolean {
      if (!enabled || !receiverMatches) return false
      // 音源仍在解析、FM 正在续池（含暂停态手动下一首）或正等待前台服务挂接起播时，
      // 播放器可能尚未进入 playWhenReady，仍需阻止完成后自动外放。
      if (pendingPreloadOnly == false || fmRefillPending || deferredPlayPending) return true
      return hasPlayer &&
        playWhenReady &&
        (
          playbackState == Player.STATE_READY ||
            playbackState == Player.STATE_BUFFERING ||
            recovering
        )
    }

    internal fun shouldAbortFmRefill(
      refillGen: Long,
      currentRefillGen: Long,
      personalFmMode: Boolean,
      recoveryGen: Long?,
      tokenMatches: Boolean,
      canContinueRecoveryAdvance: Boolean,
    ): Boolean =
      refillGen != currentRefillGen ||
        !personalFmMode ||
        (recoveryGen != null && (!tokenMatches || !canContinueRecoveryAdvance))

    /**
     * 循环解包异常 cause 链，查找 HttpDataSource.InvalidResponseCodeException。
     * 仅 401/403/410 视为 URL 过期（签名失效），需换新鲜 URL 重试；其余 4xx/5xx 不按过期处理。
     * 不做字符串匹配，避免误判；必须通过 responseCode 精确判断。
     */
    internal fun extractUrlExpireResponseCode(error: Throwable?): Int? {
      var cause: Throwable? = error
      while (cause != null) {
        if (cause is HttpDataSource.InvalidResponseCodeException) {
          val code = cause.responseCode
          return if (
            code == HttpURLConnection.HTTP_FORBIDDEN ||
            code == HttpURLConnection.HTTP_UNAUTHORIZED ||
            code == HttpURLConnection.HTTP_GONE
          ) {
            code
          } else {
            null
          }
        }
        // 兼容部分厂商/Exo 版本将 InvalidResponseCodeException 包在 PlaybackException/ExoPlaybackException 内
        cause = cause.cause
      }
      return null
    }

    /**
     * Media3 加载错误处理策略：遇到 401/403/410 签名失效时立刻放弃无效退避重试，
     * 尽快交由 [tryHandleUrlExpireRetry] 刷新直链，避免白等数秒甚至撞上 10s 缓冲看门狗；
     * 其余网络超时与 5xx 保持默认重试。
     */
    internal fun createLoadErrorHandlingPolicy(): LoadErrorHandlingPolicy =
      object : DefaultLoadErrorHandlingPolicy() {
        override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
          if (extractUrlExpireResponseCode(loadErrorInfo.exception) != null) {
            return C.TIME_UNSET
          }
          return super.getRetryDelayMsFor(loadErrorInfo)
        }
      }

    internal fun extractSafeHostForLog(url: String?): String {
      if (url.isNullOrBlank()) return "unknown"
      return try {
        val uriHost = URI(url).host
        if (!uriHost.isNullOrBlank()) return uriHost
        Uri.parse(url).host?.takeIf { it.isNotBlank() } ?: "unknown"
      } catch (_: Exception) {
        try {
          Uri.parse(url).host?.takeIf { it.isNotBlank() } ?: "unknown"
        } catch (_: Exception) {
          "unknown"
        }
      }
    }

    internal fun formatEmitErrorLog(
      errorCode: Int,
      songId: Long,
      sourceUrl: String?,
    ): String = "emitError code=$errorCode songId=$songId host=${extractSafeHostForLog(sourceUrl)}"

    /** 预加载下一曲开头的时长（微秒；PreloadStatus 参数单位为 us）。 */
    private const val PRELOAD_RANGE_US = 10_000_000L

    /** 播放该时长后才调度歌曲缓存下载，跳歌频繁场景避免浪费带宽。 */
    private const val SONG_CACHE_DOWNLOAD_DELAY_MS = 30_000L

    /** FM 已播去重集合容量。 */
    private const val FM_PLAYED_MAX_SIZE = 16

    /** 校验 onAudioInputFormatChanged 是否属于当前播放代际与活动窗口，防上一首或预载窗口串台。 */
    internal fun shouldAcceptAudioInputFormat(
      guard: AudioInputFormatGuard,
      currentPlaybackGeneration: Long,
    ): Boolean {
      if (currentPlaybackGeneration <= 0L) return false
      if (guard.eventMediaPeriodId == null || guard.eventMediaPeriodId != guard.currentMediaPeriodId) return false
      if (!guard.windowIndexMatches) return false
      if (guard.currentMediaItemTag != currentPlaybackGeneration) return false
      if (guard.eventMediaItemTag != currentPlaybackGeneration) return false
      return true
    }

    /**
     * 私人 FM 下解析 playIndex 目标索引：
     * 前端换音质重载在 FM 模式下固定传 index=0，若原生 FM 已推进到 currentIndex > 0，
     * 必须复用当前游标而非硬取队首 0，避免回跳重播第一首 FM 歌；新 FM 队列初始化时 currentIndex 为 0，同样准确。
     */
    internal fun resolvePlayIndexTarget(
      queue: PlaybackQueue,
      personalFmMode: Boolean,
      requestedIndex: Int,
    ): Int {
      if (personalFmMode && requestedIndex == 0) {
        val currentIndex = queue.getCurrentIndex()
        if (currentIndex >= 0 && queue.current() != null) {
          return currentIndex
        }
      }
      return requestedIndex
    }

    /** 定位被上下文变更中断的在途加载目标：优先校验原索引 trackKey，队列位移后回退按 trackKey 重定位，缺失返回 -1。 */
    internal fun findTrackIndexForInterruptedResolve(
      queue: PlaybackQueue,
      queueIndex: Int,
      trackKey: String,
    ): Int {
      val direct = queue.trackAt(queueIndex)
      if (direct != null && (trackKey.isEmpty() || direct.trackKey() == trackKey)) {
        return queueIndex
      }
      return if (trackKey.isNotEmpty()) queue.indexOfTrackKey(trackKey) else -1
    }

    /** 读取 content:// URI 对应音频文件字节大小；未知或非正长度返回 -1L。 */
    internal fun resolveContentLength(
      context: Context,
      uri: Uri,
    ): Long = resolveContentLength { context.contentResolver.openAssetFileDescriptor(uri, "r") }

    internal fun resolveContentLength(openDescriptor: () -> AssetFileDescriptor?): Long =
      try {
        openDescriptor()?.use { afd ->
          val length = afd.length
          if (length == AssetFileDescriptor.UNKNOWN_LENGTH || length <= 0L) -1L else length
        } ?: -1L
      } catch (_: Throwable) {
        -1L
      }

    /** 日志用 URL 脱敏：仅保留 scheme + host + path，剥离带签名的 query / fragment 与用户信息。 */
    internal fun sanitizeUrlForLog(url: String?): String {
      if (url.isNullOrBlank()) return ""
      return try {
        val parsed = URI(url)
        val scheme = parsed.scheme
        val host = parsed.host
        val path = parsed.rawPath.orEmpty()
        when {
          !scheme.isNullOrEmpty() && !host.isNullOrEmpty() -> "$scheme://$host$path"
          !scheme.isNullOrEmpty() -> "$scheme:$path"
          else -> url.substringBefore('?').substringBefore('#')
        }
      } catch (_: Exception) {
        url.substringBefore('?').substringBefore('#')
      }
    }

    @Volatile
    private var instance: PlaybackManager? = null

    @JvmStatic
    fun getInstance(context: Context): PlaybackManager =
      instance ?: synchronized(this) {
        instance ?: PlaybackManager(context).also { instance = it }
      }

    /** 已创建的播放引擎实例；未初始化时返回 null，避免日志导出顺手拉起播放线程。 */
    @JvmStatic
    fun getExistingInstance(): PlaybackManager? = instance

    /** 通知渠道（幂等创建），Service 主线程升级前台与引擎初始化共用。 */
    @JvmStatic
    fun ensureNotificationChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val channel =
        NotificationChannel(
          PlaybackConstants.CHANNEL_ID,
          context.getString(R.string.playback_notification_channel_name),
          NotificationManager.IMPORTANCE_LOW,
        )
      channel.description = context.getString(R.string.playback_notification_channel_description)
      ContextCompat.getSystemService(context, NotificationManager::class.java)?.createNotificationChannel(channel)
    }

    /**
     * FGS 启动时限兜底的占位通知：Service onCreate 在主线程立即 startForeground 用，
     * 引擎就绪后由 updateNotification 替换为带 MediaStyle 的完整通知。
     */
    @JvmStatic
    fun buildStartupNotification(context: Context): Notification {
      ensureNotificationChannel(context)
      return NotificationCompat
        .Builder(context, PlaybackConstants.CHANNEL_ID)
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle(context.getString(R.string.app_name))
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setShowWhen(false)
        .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setOngoing(true)
        .build()
    }
  }

  /** Service 生命周期在主线程回调；ensureInitialized/MediaSession 必须在播放线程创建，统一派发。 */
  fun attachService(playbackService: PlaybackService) {
    runOnPlaybackThread { attachServiceInternal(playbackService) }
  }

  @Synchronized
  private fun attachServiceInternal(playbackService: PlaybackService) {
    cancelPendingForegroundDetach()
    service = playbackService
    serviceStarted = true
    foregroundActive = true
    serviceStartRequestedAtMs = 0L
    eventLog.record("service attach")
    ensureInitialized()
    val deferred =
      deferredPlayback.consumeOnServiceAttach(
        currentGeneration = currentPlaybackGeneration,
        currentTrackKey = currentMetadata.trackKey(),
        currentSource = currentSource,
        currentResolveToken = resolveTokenCounter.get(),
        remoteMode = remoteMode,
        togetherRoomMode = togetherRoomMode,
      )
    if (deferred != null) {
      eventLog.record("play resumed after fgs attach reason=${deferred.reason}")
      resumePlaybackInternal()
      emitPlaybackState(true)
    }
    updateNotification()
  }

  fun detachService(playbackService: PlaybackService) {
    runOnPlaybackThread { detachServiceInternal(playbackService) }
  }

  @Synchronized
  private fun detachServiceInternal(playbackService: PlaybackService) {
    if (service === playbackService) {
      cancelPendingForegroundDetach()
      deferredPlayback.cancel()
      service = null
      serviceStarted = false
      foregroundActive = false
      serviceStartRequestedAtMs = 0L
      eventLog.record("service detach")
    }
  }

  fun attachPlugin(playbackPlugin: AndroidNativePlaybackPlugin) = onPlaybackThread { attachPluginInternal(playbackPlugin) }

  @Synchronized
  private fun attachPluginInternal(playbackPlugin: AndroidNativePlaybackPlugin) {
    plugin = playbackPlugin
    emitPlaybackState(true)
  }

  fun detachPlugin(playbackPlugin: AndroidNativePlaybackPlugin) = onPlaybackThread { detachPluginInternal(playbackPlugin) }

  @Synchronized
  private fun detachPluginInternal(playbackPlugin: AndroidNativePlaybackPlugin) {
    if (plugin === playbackPlugin) {
      plugin = null
      visualizerRequested = false
      fftAudioProcessor.setListener(null)
    }
  }

  /** 最近一次经 Media3 解码器实测上报的音质、曲目键与播放代际，用于去重与切回前台补推。 */
  private var currentDecodedQuality: DecodedAudioQuality? = null
  private var currentDecodedQualityTrackKey: String = ""
  private var currentDecodedQualityGeneration: Long = 0L

  /** 插件生命周期上报 WebView 前后台；隐藏期间高频事件静默，避免唤醒冻结中的 WebView 渲染。 */
  fun setWebViewVisible(visible: Boolean) {
    webViewVisible = visible
    // 后台隐藏时摘除 FFT 监听避免音频线程空算，前台恢复时按需重新挂载
    updateFftListenerAttachment()
    // 前台恢复时补推一次状态与真实解码音质：隐藏期间的事件可能被冻结的 WebView 丢弃
    if (visible) {
      runOnPlaybackThread {
        emitPlaybackState(true)
        emitCurrentDecodedAudioFormat()
      }
    }
  }

  fun load(
    url: String?,
    positionMs: Long,
    autoPlay: Boolean,
  ): JSObject = onPlaybackThread { loadInternal(url, positionMs, autoPlay) }

  @Synchronized
  private fun loadInternal(
    url: String?,
    positionMs: Long,
    autoPlay: Boolean,
  ): JSObject {
    Log.d(TAG, "load: url=${sanitizeUrlForLog(url)} positionMs=$positionMs autoPlay=$autoPlay")
    ensureInitialized()
    if (!autoPlay) ensureServiceRunning()

    remoteMode = false
    currentSource = url ?: ""
    currentMetadata.url = currentSource
    clearDecodedAudioFormat()

    cancelPromotion()
    // 切歌即停掉上一首的整曲下载：旧连接会与新播放流抢占，且单线程下载器会被旧任务占住
    AudioCacheProvider.cancelFullDownload()

    if (currentSource.isNotEmpty()) {
      try {
        val parsed = Uri.parse(currentSource)
        val scheme = parsed.scheme
        if (scheme == "http" || scheme == "https") {
          // 与播放读链 / 预载写入统一用无 songId 键，否则 isPromoted 恒 false 导致每播必重下整曲
          val cacheKey = AudioCacheProvider.resolveCacheKey(parsed)
          val sourceSnapshot = currentSource
          val ttlIndex = AudioPrefetchTtlIndex.getInstance(appContext)
          ttlIndex.markAccess(cacheKey)
          if (!ttlIndex.isPromoted(cacheKey)) {
            schedulePromotion(cacheKey, sourceSnapshot)
          }
        }
      } catch (ignored: Throwable) {
      }
    }

    clearPendingSeek()
    updateLastKnownPosition(0L)
    pendingResolveTarget = null
    resolveTokenCounter.incrementAndGet()
    fmRefillState.reset()
    resetRecoveryState()
    pendingHistorySongId = 0L
    cancelSongCacheDownload()

    val p = player ?: return buildState()
    clearDeferredPlaybackStart()
    currentPlaybackGeneration = playbackGenerationCounter.incrementAndGet()
    val startAction = if (autoPlay) prepareForegroundForPlaybackStart() else null
    if (!autoPlay || startAction != PlaybackStartAction.PLAY_NOW) {
      // 换源可能继承旧的 playWhenReady=true，先置 false 避免 prepare() 在 FGS 就绪前提前申请音频焦点
      p.playWhenReady = false
    }
    p.setMediaItem(buildMediaItem(currentSource, currentMetadata, currentPlaybackGeneration))
    p.prepare()
    durationCalibratedForSource = ""
    if (positionMs > 0) {
      p.seekTo(positionMs)
      beginPendingSeek(positionMs)
    }
    when (startAction) {
      PlaybackStartAction.PLAY_NOW -> p.playWhenReady = true
      PlaybackStartAction.DEFER_UNTIL_SERVICE_ATTACH -> deferPlaybackStartUntilServiceAttach("load")
      PlaybackStartAction.ABORT_BLOCKED, null -> p.playWhenReady = false
    }
    updateNotification()
    emitPlaybackState(true)
    return buildState()
  }

  fun play(): JSObject = onPlaybackThread { playInternal() }

  @Synchronized
  private fun playInternal(): JSObject {
    ensureInitialized()
    resumePlaybackInternal()
    updateNotification()
    emitPlaybackState(true)
    return buildState()
  }

  fun pause(): JSObject = onPlaybackThread { pauseInternal() }

  @Synchronized
  private fun pauseInternal(): JSObject {
    ensureInitialized()
    eventLog.record("pauseInternal")
    clearDeferredPlaybackStart()
    fmRefillState.cancelOnPause()
    // 异步解析期间用户点暂停：实时改写待落盘解析任务的播放意图，避免解析完成后自动开播
    pendingResolveTarget?.preloadOnly = true
    player?.pause()
    updateNotification()
    emitPlaybackState(true)
    return buildState()
  }

  fun stop(): JSObject = onPlaybackThread { stopInternal() }

  @Synchronized
  private fun stopInternal(): JSObject {
    ensureInitialized()
    clearDeferredPlaybackStart()
    pendingResolveTarget = null
    resolveTokenCounter.incrementAndGet()
    fmRefillState.reset()
    cancelPendingRecovery()
    cancelSongCacheDownload()
    player?.pause()
    player?.seekTo(0L)
    clearPendingSeek()
    updateLastKnownPosition(0L)
    stopProgressUpdates()
    updateNotification()
    emitPlaybackState(true)
    return buildState()
  }

  private fun schedulePromotion(
    cacheKey: String,
    sourceSnapshot: String,
  ) {
    cancelPromotion()
    val urlSnapshot = sourceSnapshot
    val holder = arrayOfNulls<Runnable>(1)
    val r =
      Runnable {
        val curSource = currentSource
        if (urlSnapshot != curSource) {
          if (pendingPromotionRunnable === holder[0]) pendingPromotionRunnable = null
          return@Runnable
        }
        val p = player
        if (p != null && !p.isPlaying && !p.playWhenReady) {
          if (pendingPromotionRunnable === holder[0]) pendingPromotionRunnable = null
          return@Runnable
        }
        if (p != null && p.playbackState == Player.STATE_BUFFERING) {
          // 缓冲中不起第二连接：整曲下载会与播放流抢占，把 stall 越拖越久
          if (pendingPromotionRunnable === holder[0]) pendingPromotionRunnable = null
          return@Runnable
        }
        if (pendingPromotionRunnable === holder[0]) pendingPromotionRunnable = null
        AudioCacheProvider.prefetchUrlFull(appContext, urlSnapshot)
        Log.d(TAG, "promotion scheduled (download starts): $cacheKey")
      }
    holder[0] = r
    pendingPromotionRunnable = r
    playbackHandler.postDelayed(r, PROMOTE_AFTER_MS)
  }

  private fun cancelPromotion() {
    val r = pendingPromotionRunnable
    if (r != null) {
      playbackHandler.removeCallbacks(r)
      pendingPromotionRunnable = null
    }
  }

  fun shutdownAll() = onPlaybackThread { shutdownAllInternal() }

  @Synchronized
  private fun shutdownAllInternal() {
    try {
      cleanupInternal()
      preloadManager?.release()
      preloadManager = null
    } catch (e: Exception) {
      Log.w(TAG, "shutdownAll cleanup failed", e)
    }
    unregisterAudioBecomingNoisyReceiver()
    try {
      val island = Intent(appContext, DynamicIslandService::class.java)
      appContext.stopService(island)
      dynamicIslandService = null
    } catch (e: Exception) {
      Log.w(TAG, "shutdownAll stop dynamic island failed", e)
    }
    try {
      val playback = Intent(appContext, PlaybackService::class.java)
      appContext.stopService(playback)
      serviceStarted = false
      serviceStartRequestedAtMs = 0L
    } catch (e: Exception) {
      Log.w(TAG, "shutdownAll stop playback service failed", e)
    }
  }

  fun cleanup(): JSObject = onPlaybackThread { cleanupInternal() }

  @Synchronized
  private fun cleanupInternal(): JSObject {
    ensureInitialized()
    val p = player
    if (p != null) {
      p.pause()
      p.seekTo(0L)
      p.stop()
      p.clearMediaItems()
    }
    currentSource = ""
    currentMetadata = TrackMetadata()
    liked = false
    carLyricState.clear()
    personalFmMode = false
    fmRefillState.reset()
    clearDeferredPlaybackStart()
    remoteMode = false
    remoteIsPlaying = false
    updateRemoteWakeLock()
    clearDecodedAudioFormat()
    cancelPromotion()
    AudioCacheProvider.cancelAllPrefetch()
    clearPendingSeek()
    updateLastKnownPosition(0L)
    playbackQueue.replace(null, -1, PlaybackQueue.RepeatMode.OFF, false)
    durationCalibratedForSource = ""
    pendingResolveTarget = null
    resolveTokenCounter.incrementAndGet()
    currentPlaybackGeneration = 0L
    resetRecoveryState()
    pendingHistorySongId = 0L
    cancelSongCacheDownload()
    stopProgressUpdates()
    // 清空后还会复用播放器和预载器，仅在退出时释放预载器。
    releaseNextTrackPreload()
    updateMediaSessionButtons()
    clearNotification()
    emitPlaybackState(true)
    return buildState()
  }

  fun seek(positionMs: Long): JSObject = onPlaybackThread { seekInternal(positionMs) }

  @Synchronized
  private fun seekInternal(positionMs: Long): JSObject {
    ensureInitialized()
    cancelPendingRecovery()
    val safePositionMs = max(0L, positionMs)
    // seek 后播放侧要重新填缓冲：先摘掉下一曲预载避免其与播放侧争加载资源，
    // 缓冲补齐（READY）后由 onPlaybackStateChanged 重建
    releaseNextTrackPreload()
    beginPendingSeek(safePositionMs)
    remoteMode = false
    // 手动 seek 是打断僵死缓冲的恢复手段，给看门狗一轮全新的自救机会
    bufferingRecoveries = 0
    bufferingRecoveryAnchorMs = -1L
    stallErrorEmitted = false

    val p = player
    if (p != null) {
      if (p.currentMediaItem == null || currentSource.isEmpty() || p.playbackState == Player.STATE_IDLE) {
        val wantsPlay =
          shouldPreservePlayIntentOnIdleSeek(
            playWhenReady = p.playWhenReady,
            pending = deferredPlayback.pending,
            currentGeneration = currentPlaybackGeneration,
            currentTrackKey = currentMetadata.trackKey(),
            currentSource = currentSource,
            currentResolveToken = resolveTokenCounter.get(),
            remoteMode = remoteMode,
            togetherRoomMode = togetherRoomMode,
          )
        clearDeferredPlaybackStart()
        val startAction = if (wantsPlay) prepareForegroundForPlaybackStart() else null
        if (!wantsPlay || startAction != PlaybackStartAction.PLAY_NOW) {
          p.pause()
        }
        p.setMediaItem(buildMediaItem(currentSource, currentMetadata, ensureActivePlaybackGeneration()), safePositionMs)
        p.prepare()
        when (startAction) {
          PlaybackStartAction.PLAY_NOW -> p.playWhenReady = true
          PlaybackStartAction.DEFER_UNTIL_SERVICE_ATTACH -> deferPlaybackStartUntilServiceAttach("seek")
          PlaybackStartAction.ABORT_BLOCKED, null -> p.playWhenReady = false
        }
      } else {
        p.seekTo(safePositionMs)
      }
      if (p.playbackState == Player.STATE_BUFFERING && p.playWhenReady) {
        startBufferingWatchdog()
      }
    }

    updateNotification()
    emitPlaybackState(true)
    return buildState()
  }

  fun setVolume(volume: Float) = onPlaybackThread { setVolumeInternal(volume) }

  @Synchronized
  private fun setVolumeInternal(volume: Float) {
    ensureInitialized()
    player?.volume = volume.coerceIn(0f, 1f)
    emitPlaybackState(false)
    updateNotification()
  }

  fun setRate(rate: Float) = onPlaybackThread { setRateInternal(rate) }

  @Synchronized
  private fun setRateInternal(rate: Float) {
    ensureInitialized()
    player?.setPlaybackSpeed(rate.coerceIn(0.25f, 3f))
    emitPlaybackState(false)
    updateNotification()
  }

  fun updateMetadata(metadata: TrackMetadata?) = onPlaybackThread { updateMetadataInternal(metadata) }

  @Synchronized
  private fun updateMetadataInternal(metadata: TrackMetadata?) {
    val next = metadata ?: TrackMetadata()
    if (isStaleMetadataGeneration(next.playbackGeneration, currentPlaybackGeneration)) {
      eventLog.record(
        "updateMetadata stale gen=${next.playbackGeneration} cur=$currentPlaybackGeneration songId=${next.songId}",
      )
      return
    }
    val nextLiked = next.canLike && next.liked
    next.liked = nextLiked
    // 仅曲目真正切换时作废歌词时间轴：标题/歌手被前端后补（详情、封面兜底）也会改 identity，
    // 按 identity 清空会让当前曲的原生时间轴凭空消失，锁屏后再也推不回来，歌词就此冻住
    if (next.trackKey() != currentMetadata.trackKey()) {
      cancelPendingRecovery()
      carLyricState.clear()
    }
    currentMetadata = next
    liked = nextLiked
    playbackQueue.updateTrackLiked(next.trackKey(), nextLiked)
    loadCoverBitmapAsync(currentMetadata.coverUrl)
    refreshCurrentMediaItemMetadata()
    updateMediaSessionButtons()
    updateNotification()
    emitPlaybackState(true)
  }

  fun updateQueueContext(
    likedState: Boolean,
    canSkipPreviousState: Boolean,
    personalFmModeState: Boolean,
    controllerEnabledState: Boolean,
    desktopLyricButtonEnabledState: Boolean,
    desktopLyricEnabledState: Boolean,
    queueTracks: List<PlaybackQueue.Track>?,
    queueCurrentIndex: Int,
    repeatMode: String,
    fmRecentSongIds: List<Long>,
    togetherRoomModeState: Boolean,
  ) = onPlaybackThread {
    updateQueueContextInternal(
      likedState,
      canSkipPreviousState,
      personalFmModeState,
      controllerEnabledState,
      desktopLyricButtonEnabledState,
      desktopLyricEnabledState,
      queueTracks,
      queueCurrentIndex,
      repeatMode,
      fmRecentSongIds,
      togetherRoomModeState,
    )
  }

  @Synchronized
  private fun updateQueueContextInternal(
    likedState: Boolean,
    canSkipPreviousState: Boolean,
    personalFmModeState: Boolean,
    controllerEnabledState: Boolean,
    desktopLyricButtonEnabledState: Boolean,
    desktopLyricEnabledState: Boolean,
    queueTracks: List<PlaybackQueue.Track>?,
    queueCurrentIndex: Int,
    repeatMode: String,
    fmRecentSongIds: List<Long>,
    togetherRoomModeState: Boolean,
  ) {
    liked = likedState
    currentMetadata.liked = likedState
    canSkipPrevious = canSkipPreviousState
    personalFmMode = personalFmModeState
    if (!personalFmModeState) {
      fmRefillState.reset()
    }
    controllerEnabled = controllerEnabledState
    desktopLyricButtonEnabled = desktopLyricButtonEnabledState
    desktopLyricEnabled = desktopLyricEnabledState
    if (togetherRoomMode != togetherRoomModeState) {
      clearDeferredPlaybackStart()
      cancelPendingRecovery()
    }
    togetherRoomMode = togetherRoomModeState

    playbackQueue.replace(
      queueTracks,
      queueCurrentIndex,
      PlaybackQueue.RepeatMode.fromString(repeatMode),
      personalFmModeState,
    )

    seedFmPlayed(fmRecentSongIds)
    prefetchUpcomingUrls()
    updateMediaSessionButtons()
    updateNotification()
    emitPlaybackState(false)
  }

  fun updateNotificationPrefs(
    controllerEnabledState: Boolean,
    desktopLyricButtonEnabledState: Boolean,
    carBluetoothLyricsEnabledState: Boolean = false,
  ) = onPlaybackThread {
    updateNotificationPrefsInternal(
      controllerEnabledState,
      desktopLyricButtonEnabledState,
      carBluetoothLyricsEnabledState,
    )
  }

  @Synchronized
  private fun updateNotificationPrefsInternal(
    controllerEnabledState: Boolean,
    desktopLyricButtonEnabledState: Boolean,
    carBluetoothLyricsEnabledState: Boolean,
  ) {
    controllerEnabled = controllerEnabledState
    desktopLyricButtonEnabled = desktopLyricButtonEnabledState
    carLyricState.enabled = carBluetoothLyricsEnabledState
    if (carLyricState.enabled && !carLyricState.hasTimeline) {
      requestCarLyricTimeline(currentMetadata)
    }
    updateMediaSessionButtons()
    refreshCurrentMediaItemMetadata()
    updateNotification()
  }

  /**
   * 按播放位置推进车机歌词行。歌词时钟只有这一个（ExoPlayer 位置），
   * 与窗口可见性无关，锁屏时同样推进。
   */
  @Synchronized
  private fun refreshCarBluetoothLyric() {
    if (!carLyricState.enabled || !carLyricState.advance(getLyricPositionMs())) return
    refreshCurrentMediaItemMetadata()
    updateMediaSessionButtons()
  }

  private fun parseCarBluetoothLyricLines(json: String?): List<CarLyricLine> {
    if (json.isNullOrEmpty() || json == "[]") return emptyList()
    val lines = ArrayList<CarLyricLine>()
    try {
      val array = org.json.JSONArray(json)
      for (i in 0 until array.length()) {
        val item = array.getJSONObject(i)
        val words = item.optJSONArray("words") ?: continue
        val text = StringBuilder()
        for (j in 0 until words.length()) {
          text.append(words.getJSONObject(j).optString("word", ""))
        }
        val value = text.toString().trim()
        if (value.isNotEmpty()) lines.add(CarLyricLine(item.optLong("startTime", 0L), value))
      }
    } catch (e: Exception) {
      Log.w(TAG, "parse car bluetooth lyric failed", e)
    }
    return lines
  }

  /**
   * 原生补词：锁屏/后台时 WebView 不再推送歌词时间轴，切歌后由原生向内嵌 API 取词。
   * 必须在播放线程调用；结果回写前校验曲目未变，避免跨曲串行。
   */
  private fun requestCarLyricTimeline(metadata: TrackMetadata) {
    if (!carLyricState.enabled || metadata.title.isBlank()) return
    if (!carLyricState.beginFetch(metadata.songId)) return
    val snapshot = metadata.copy()
    carLyricExecutor.execute {
      val lines = CarLyricTimeline.fetch(snapshot)
      runOnPlaybackThread {
        carLyricState.endFetch(snapshot.songId)
        // 非数字 ID（如酷狗 hash）的 songId 恒为 0，需回退到标题/歌手判定是否仍是当前曲
        val sameTrack =
          if (snapshot.songId > 0L) {
            currentMetadata.songId == snapshot.songId
          } else {
            currentMetadata.title == snapshot.title && currentMetadata.artist == snapshot.artist
          }
        if (!sameTrack) return@runOnPlaybackThread
        // 已有该曲的歌词内容时以它为准，避免两套解析互相覆盖
        if (carLyricState.isOwnedBy(snapshot.songId)) return@runOnPlaybackThread
        if (lines.isEmpty()) return@runOnPlaybackThread
        carLyricState.applyTimeline(lines, snapshot.songId)
        refreshCarBluetoothLyric()
      }
    }
  }

  fun setAllowMixWithOthers(allow: Boolean) = onPlaybackThread { setAllowMixWithOthersInternal(allow) }

  @Synchronized
  private fun setAllowMixWithOthersInternal(allow: Boolean) {
    if (allow == allowMixWithOthers && allowMixPrefSynced) return
    allowMixPrefSynced = false
    try {
      val prefs = appContext.getSharedPreferences("${appContext.packageName}_preferences", Context.MODE_PRIVATE)
      writeAllowMixWithOthersPref(prefs, allow)
      allowMixPrefSynced = true
    } catch (_: Exception) {
    }
    if (allow == allowMixWithOthers) return
    allowMixWithOthers = allow
    player?.setAudioAttributes(
      AudioAttributes
        .Builder()
        .setUsage(C.USAGE_MEDIA)
        .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
        .build(),
      !allowMixWithOthers,
    )
    eventLog.record("audioFocus allowMix=$allow")
  }

  fun setPauseOnDeviceSwitch(enabled: Boolean) = onPlaybackThread { setPauseOnDeviceSwitchInternal(enabled) }

  @Synchronized
  private fun setPauseOnDeviceSwitchInternal(enabled: Boolean) {
    pauseOnDeviceSwitch = enabled
    val prefs = appContext.getSharedPreferences("${appContext.packageName}_preferences", Context.MODE_PRIVATE)
    writePauseOnDeviceSwitchPref(prefs, enabled)
  }

  fun syncApiContext(
    baseUrl: String?,
    cookieValue: String?,
    level: String?,
    rawLevel: String?,
    disableAiAudioState: Boolean,
    playSongDemoState: Boolean,
    songCacheEnabledState: Boolean,
    pluginSourcesState: Map<String, List<String>>,
    force: Boolean = false,
  ) = onPlaybackThread {
    syncApiContextInternal(
      baseUrl,
      cookieValue,
      level,
      rawLevel,
      disableAiAudioState,
      playSongDemoState,
      songCacheEnabledState,
      pluginSourcesState,
      force,
    )
  }

  @Synchronized
  private fun syncApiContextInternal(
    baseUrl: String?,
    cookieValue: String?,
    level: String?,
    rawLevel: String?,
    disableAiAudioState: Boolean,
    playSongDemoState: Boolean,
    songCacheEnabledState: Boolean,
    pluginSourcesState: Map<String, List<String>>,
    force: Boolean = false,
  ) {
    val previousCookie = cookie
    apiBaseUrl = baseUrl?.trim() ?: ""
    cookie = cookieValue?.trim() ?: ""
    val loggedOut = previousCookie.isNotEmpty() && cookie.isEmpty()
    if (loggedOut) {
      liked = false
      currentMetadata.liked = false
      playbackQueue.clearLiked()
      updateMediaSessionButtons()
      updateNotification()
    }
    disableAiAudio = disableAiAudioState
    playSongDemo = playSongDemoState
    songCacheEnabled = songCacheEnabledState
    if (!level.isNullOrEmpty()) {
      songLevel = level
    }
    val invalidated =
      urlResolver.updateContext(
        apiBaseUrl,
        cookie,
        songLevel,
        rawLevel,
        disableAiAudio,
        playSongDemo,
        songCacheEnabledState,
        pluginSourcesState,
        force,
      )
    if (invalidated) {
      // 快照被上下文变更中断的在途解析，确保按新上下文续跑或显式收口，避免前端永久卡在 trackLoading=true
      val interruptedResolve = pendingResolveTarget
      pendingResolveTarget = null
      // 音质/账号/插件/缓存上下文失效时，清掉队列已绑定的旧 URL 与预载，避免切音质后继续播旧流与污染缓存
      resolveTokenCounter.incrementAndGet()
      playbackQueue.clearResolvedUrls()
      releaseNextTrackPreload()
      AudioCacheProvider.cancelAllPrefetch()
      cancelSongCacheDownload()
      if (interruptedResolve != null) {
        resumeInterruptedResolveAfterContextChange(interruptedResolve)
      } else if (recoveryInFlight) {
        cancelPendingRecovery()
        emitPlaybackState(true)
        updateNotification()
      }
    }
    prefetchUpcomingUrls()
  }

  private fun resumeInterruptedResolveAfterContextChange(interrupted: PendingResolveTarget) {
    val matchedIndex = findTrackIndexForInterruptedResolve(playbackQueue, interrupted.queueIndex, interrupted.trackKey)
    when (interrupted) {
      is PendingResolveTarget.PlayIndex -> {
        if (matchedIndex >= 0) {
          Log.i(TAG, "resume interrupted playIndex after context change: index=$matchedIndex preload=${interrupted.preloadOnly}")
          playIndexAtInternal(matchedIndex, interrupted.positionMs, interrupted.preloadOnly)
        } else {
          Log.w(TAG, "interrupted playIndex target missing after context change: index=${interrupted.queueIndex}")
          emitPlaybackState(true)
          emitError(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "resolve cancelled: queue changed")
          updateNotification()
        }
      }
      is PendingResolveTarget.Advance -> {
        val policy = interrupted.policy
        if (policy.recoveryGen != null && !canContinueAdvance(policy.recoveryGen)) {
          recoveryInFlight = false
          emitPlaybackState(true)
          updateNotification()
          return
        }
        val track = if (matchedIndex >= 0) playbackQueue.trackAt(matchedIndex) else null
        if (track != null) {
          playbackQueue.setCurrentIndex(matchedIndex)
          Log.i(TAG, "resume interrupted advance after context change: source=${policy.source} preload=${interrupted.preloadOnly}")
          resolveAndPlayAsync(track, policy, interrupted.preloadOnly)
        } else {
          Log.w(TAG, "interrupted advance target missing after context change: source=${policy.source}")
          if (policy.recoveryGen != null) recoveryInFlight = false
          emitPlaybackState(true)
          emitError(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "resolve cancelled: queue changed")
          updateNotification()
        }
      }
    }
  }

  fun syncRemoteState(
    playing: Boolean,
    positionMs: Long,
    durationMs: Long,
  ) = onPlaybackThread { syncRemoteStateInternal(playing, positionMs, durationMs) }

  @Synchronized
  private fun syncRemoteStateInternal(
    playing: Boolean,
    positionMs: Long,
    durationMs: Long,
  ) {
    ensureInitialized()
    ensureServiceRunning()
    clearDeferredPlaybackStart()
    cancelPendingRecovery()
    remoteMode = true
    remoteIsPlaying = playing
    remotePositionMs = max(0L, positionMs)
    remoteDurationMs = max(0L, durationMs)
    remoteAnchorNano = System.nanoTime()
    mainLyricClockListener?.invoke()
    updateRemoteWakeLock()
    refreshCurrentMediaItemMetadata()
    updateNotification()
  }

  private fun isEffectivelyPlaying(): Boolean {
    if (remoteMode) return remoteIsPlaying
    if (!onPlaybackLooper()) return cachedIsPlaying
    return player?.isPlaying == true
  }

  private fun isNotificationPlaybackActiveNow(): Boolean {
    val p = player
    return isNotificationPlaybackActive(
      remoteMode = remoteMode,
      remoteIsPlaying = remoteIsPlaying,
      isPlaying = isEffectivelyPlaying(),
      playWhenReady = p?.playWhenReady == true,
      pendingPreloadOnly = pendingResolveTarget?.preloadOnly,
      recoveryInFlight = recoveryInFlight,
      deferredPlayPending = deferredPlayback.isPending(),
      fmRefillInFlight = fmRefillState.inFlight,
    )
  }

  /**
   * 播放意图：`playWhenReady` 在缓冲/重建音源期间保持为 true，不像 `isPlaying` 会瞬间抖动。
   * 元数据里是否用歌词行替换歌名必须基于它，否则替换音源触发的 isPlaying 抖动会反过来
   * 改变元数据，形成「替换 → 抖动 → 再次替换」的自激循环（播放/暂停按钮快速闪烁）。
   */
  private fun isPlaybackIntentPlaying(): Boolean {
    if (remoteMode) return remoteIsPlaying
    if (!onPlaybackLooper()) return cachedIsPlaying
    return player?.playWhenReady == true
  }

  private fun isEffectivelyBuffering(): Boolean {
    if (remoteMode) return false
    if (!onPlaybackLooper()) return cachedIsBuffering
    return player?.playbackState == Player.STATE_BUFFERING
  }

  private fun updateRemoteWakeLock() {
    if (remoteMode && remoteIsPlaying) {
      if (remoteWakeLock == null) {
        val pm = appContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        remoteWakeLock =
          pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SPlayer::RemoteAudio").apply {
            setReferenceCounted(false)
          }
      }
      remoteWakeLock?.let {
        if (!it.isHeld) {
          it.acquire(4 * 60 * 60 * 1000L)
        }
      }
    } else {
      remoteWakeLock?.let {
        if (it.isHeld) it.release()
      }
    }
  }

  fun buildState(): JSObject = onPlaybackThread { buildStateInternal() }

  /** 收集播放引擎诊断快照，供日志导出定位卡顿、无声与状态异常。 */
  fun describeDiagnostics(): String =
    onPlaybackThread {
      val lines = StringBuilder()
      val p = player
      lines.appendLine("引擎已初始化: ${p != null}")
      if (p != null) {
        lines.appendLine(
          "播放状态: ${playerStateName(p.playbackState)} playWhenReady=${p.playWhenReady} " +
            "isPlaying=${p.isPlaying} suppress=${p.playbackSuppressionReason}",
        )
        val durationMs = p.duration.takeIf { it > 0L } ?: getDurationMs()
        lines.appendLine(
          "进度: ${p.currentPosition} / $durationMs ms " +
            "(buffered=${p.totalBufferedDuration}ms, ${p.bufferedPercentage}%)",
        )
        lines.appendLine(
          "音量: ${p.volume} 倍速: ${p.playbackParameters.speed}",
        )
        lines.appendLine("播放列表: count=${p.mediaItemCount} index=${p.currentMediaItemIndex}")
        val lastUnderrunAgoMs =
          if (audioUnderrunCount > 0) SystemClock.elapsedRealtime() - lastAudioUnderrunAtMs else -1L
        lines.appendLine(
          "音频输出: trackRate=${audioTrackSampleRate}Hz trackBuffer=${audioTrackBufferSizeBytes}B " +
            "underruns=$audioUnderrunCount lastUnderrunAgoMs=$lastUnderrunAgoMs",
        )
        p.playerError?.let { error ->
          lines.appendLine(
            "播放错误: code=${error.errorCode} cause=${error.cause?.javaClass?.simpleName ?: "none"}",
          )
        }
      }
      lines.appendLine(
        "当前曲目: songId=${currentMetadata.songId} level=$songLevel " +
          "host=${sanitizeHostForLog(currentSource)}",
      )
      lines.appendLine(
        "队列: size=${playbackQueue.size()} index=${playbackQueue.getCurrentIndex()} " +
          "repeat=${playbackQueue.getRepeatMode()} fm=$personalFmMode",
      )
      lines.appendLine(
        "运行模式: remote=$remoteMode together=$togetherRoomMode liked=$liked " +
          "webViewVisible=$webViewVisible serviceStarted=$serviceStarted",
      )
      lines.appendLine(
        "自愈: bufferingRecoveries=$bufferingRecoveries anchorMs=$bufferingRecoveryAnchorMs " +
          "stallErrorEmitted=$stallErrorEmitted stuckRebuildDone=$stuckRebuildDone " +
          "nativeRecoveryAttempts=$nativeRecoveryAttempts urlExpireRetried=$urlExpireRetried",
      )
      lines.appendLine(
        "缓存/预载: songCacheEnabled=$songCacheEnabled disableAiAudio=$disableAiAudio " +
          "playSongDemo=$playSongDemo preloadedNext=${preloadedNextItem != null}",
      )
      val pendingSeek = if (pendingSeekPositionMs == C.TIME_UNSET) "-" else "$pendingSeekPositionMs ms"
      lines.appendLine("待处理 seek: $pendingSeek; api host=${sanitizeHostForLog(apiBaseUrl)}")
      val recentEvents = eventLog.snapshot()
      if (recentEvents.isNotEmpty()) {
        lines.appendLine("原生播放事件 (最近 ${recentEvents.size} 条):")
        for (entry in recentEvents) {
          lines.appendLine("  $entry")
        }
      }
      lines.toString()
    }

  private fun playerStateName(state: Int): String =
    when (state) {
      Player.STATE_IDLE -> "IDLE"
      Player.STATE_BUFFERING -> "BUFFERING"
      Player.STATE_READY -> "READY"
      Player.STATE_ENDED -> "ENDED"
      else -> "UNKNOWN($state)"
    }

  @Synchronized
  private fun buildStateInternal(): JSObject {
    ensureInitialized()
    val state = JSObject()
    val p = player
    val recovering = recoveryInFlight && p != null && p.playWhenReady
    state.put("src", currentSource)
    state.put("songId", currentMetadata.songId)
    state.put("paused", !recovering && (p == null || !p.playWhenReady || !p.isPlaying))
    state.put("ready", p != null && p.playbackState == Player.STATE_READY)
    state.put("playWhenReady", p?.playWhenReady == true)
    state.put("playing", p?.isPlaying == true)
    state.put("buffering", recovering || (p != null && p.playbackState == Player.STATE_BUFFERING))
    state.put("durationMs", getDurationMs())
    state.put("positionMs", getPositionMs())
    state.put("volume", p?.volume ?: 1f)
    state.put("playbackRate", p?.playbackParameters?.speed ?: 1f)
    state.put("playbackGeneration", currentPlaybackGeneration)
    state.put("errorCode", 0)
    return state
  }

  fun getLyricPositionMs(): Long {
    if (remoteMode) {
      val elapsedMs =
        if (remoteIsPlaying) {
          (System.nanoTime() - remoteAnchorNano) / 1_000_000L
        } else {
          0L
        }
      val positionMs = max(0L, remotePositionMs + elapsedMs)
      return if (remoteDurationMs > 0L) positionMs.coerceAtMost(remoteDurationMs) else positionMs
    }
    // 播放线程外返回 250ms tick 快照并用本地单调时钟补齐阶梯间隙：
    // 跨线程读 player 仍被避免，同时主播放器逐词扫光的渐变按连续时间推进，
    // 直接暴露阶梯快照会把扫光退化成 4Hz 定格跳变
    if (!onPlaybackLooper()) return interpolatePositionSnapshot()
    return getPositionMs()
  }

  /**
   * 播放线程外的歌词时钟：以上次位置快照为锚点，按缓存播放速率用系统单调时钟推进，
   * 把 250ms tick 的阶梯快照补成逐帧平滑的连续时间。
   * 仅在播放中插值，暂停/缓冲时保持快照冻结；seek 时快照被同步为目标位置，
   * 插值随即从目标处平滑推进，不做额外冻结（点击歌词行后扫光须立即跟上，
   * 曾因按 pendingSeek 状态冻结导致定格数秒）；
   * 结果钳制在缓存媒体时长内防止越界。
   */
  private fun interpolatePositionSnapshot(): Long {
    val basePositionMs = max(0L, lastKnownPositionMs)
    val anchorNano = lastKnownPositionAnchorNano
    if (!cachedIsPlaying || anchorNano == 0L) return basePositionMs
    val elapsedMs = (System.nanoTime() - anchorNano) / 1_000_000L
    if (elapsedMs <= 0L) return basePositionMs
    val interpolated = basePositionMs + (elapsedMs * cachedPlaybackRate).toLong()
    return if (cachedDurationMs > 0L) interpolated.coerceAtMost(cachedDurationMs) else interpolated
  }

  /**
   * 统一写入线程外可读的位置快照并刷新插值锚点。
   * 切歌/seek/暂停/进度 tick 等所有更新快照的路径必须走此入口，
   * 保证插值起点与快照值始终一一对应。
   */
  private fun updateLastKnownPosition(positionMs: Long) {
    lastKnownPositionMs = positionMs
    lastKnownPositionAnchorNano = System.nanoTime()
  }

  fun getLyricPlaybackRate(): Float {
    if (remoteMode) return 1f
    if (!onPlaybackLooper()) return cachedPlaybackRate
    return player?.playbackParameters?.speed ?: 1f
  }

  /**
   * 读取当前曲目内嵌封面的原始字节
   *
   * 只有本地源（content:// / file:// / 绝对路径）才有内嵌封面，远端流直接返回 null；
   * [MediaMetadataRetriever] 会打开文件流，调用方必须放到后台线程执行。
   */
  fun readRawCoverBytes(): ByteArray? {
    val source = currentSource
    if (source.isEmpty()) return null
    val scheme =
      try {
        Uri.parse(source).scheme?.lowercase()
      } catch (ignored: Exception) {
        null
      }
    if (scheme != null && scheme != "content" && scheme != "file") return null

    var retriever: MediaMetadataRetriever? = null
    return try {
      retriever = MediaMetadataRetriever()
      retriever.setDataSource(appContext, Uri.parse(source))
      retriever.embeddedPicture
    } catch (error: Exception) {
      Log.w(TAG, "read embedded cover failed", error)
      null
    } finally {
      try {
        retriever?.release()
      } catch (ignored: Exception) {
      }
    }
  }

  /**
   * 读取当前曲目内嵌封面并编码为 data URL（供高清封面与海报导出使用）
   *
   * mime 统一按 JPEG 声明，与桌面端主进程的做法一致：渲染端会按内容嗅探解码，非 JPEG 内嵌封面同样可用。
   * @returns 形如 data:image/jpeg;base64,... ；非本地源或无内嵌封面返回 null
   */
  fun readRawCoverDataUrl(): String? {
    val bytes = readRawCoverBytes() ?: return null
    return "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
  }

  fun setMainLyricClockListener(listener: (() -> Unit)?) {
    mainLyricClockListener = listener
  }

  fun handleNotificationAction(action: String?) = onPlaybackThread { handleNotificationActionInternal(action) }

  @Synchronized
  private fun handleNotificationActionInternal(action: String?) {
    if (action == null) return
    Log.d(
      TAG,
      "notification action=$action fm=$personalFmMode queueSize=${playbackQueue.size()}",
    )

    when (action) {
      PlaybackConstants.ACTION_TOGGLE_PLAYBACK -> {
        if (remoteMode || togetherRoomMode) {
          val playing = if (remoteMode) remoteIsPlaying else player?.isPlaying == true
          emitCustomAction(if (playing) "pause" else "play", null, null, null, null, true, null)
        } else {
          if (player == null) return
          if (isNotificationPlaybackActiveNow()) pauseInternal() else playInternal()
        }
      }
      PlaybackConstants.ACTION_NEXT -> {
        if (togetherRoomMode) {
          emitCustomAction("next", null, null, null, null, true, null)
          return
        }
        cancelPendingRecovery()
        val next = playbackQueue.advanceRaw(false)
        if (next != null) {
          resolveAndPlayAsync(next, "next", true, 5)
          return
        }
        if (personalFmMode) {
          requestFmRefill("next")
          return
        }
        Log.w(TAG, "advance returned null: queue empty or all skipped")
      }
      PlaybackConstants.ACTION_PREVIOUS -> {
        if (togetherRoomMode) {
          emitCustomAction("previous", null, null, null, null, true, null)
          return
        }
        if (personalFmMode) {
          // FM 无上一首语义，与 JS prevTrack 的 FM no-op 行为对齐
          Log.d(TAG, "previous ignored in personal fm mode")
          return
        }
        cancelPendingRecovery()
        val prev = playbackQueue.backRaw()
        if (prev != null) {
          resolveAndPlayAsync(prev, "previous", false, 3)
        } else {
          Log.w(TAG, "back returned null: queue empty or all skipped")
        }
      }
      PlaybackConstants.ACTION_FAVORITE -> toggleFavoriteAsync()
      PlaybackConstants.ACTION_DESKTOP_LYRIC -> {
        desktopLyricEnabled = !desktopLyricEnabled
        if (desktopLyricEnabled) showDynamicIsland() else hideDynamicIsland()
        updateMediaSessionButtons()
        updateNotification()
        emitCustomAction("dynamicIsland", null, null, desktopLyricEnabled, null, true, null)
      }
      PlaybackConstants.ACTION_COLLAPSE -> {
        collapsed = !collapsed
        updateNotification()
        emitCustomAction("collapse", null, null, null, collapsed, true, null)
      }
    }
  }

  private fun handleSessionAction(action: String?): Boolean {
    if (action == null) return false
    return when (action) {
      PlaybackConstants.ACTION_NEXT, PlaybackConstants.ACTION_PREVIOUS -> {
        handleNotificationAction(action)
        true
      }
      PlaybackConstants.ACTION_FAVORITE -> {
        if (!currentMetadata.canLike) return false
        handleNotificationAction(action)
        true
      }
      PlaybackConstants.ACTION_DESKTOP_LYRIC -> {
        if (!desktopLyricButtonEnabled) return false
        handleNotificationAction(action)
        true
      }
      else -> false
    }
  }

  private fun handleCustomCommand(customCommand: SessionCommand?): SessionResult {
    if (customCommand?.customAction == null) {
      return SessionResult(SessionResult.RESULT_ERROR_NOT_SUPPORTED)
    }
    return if (handleSessionAction(customCommand.customAction)) {
      SessionResult(SessionResult.RESULT_SUCCESS)
    } else {
      SessionResult(SessionResult.RESULT_ERROR_NOT_SUPPORTED)
    }
  }

  /** 是否处于播放线程（内联快路径判定）。 */
  private fun onPlaybackLooper(): Boolean = Looper.myLooper() == playbackThread.looper

  /** 把动作派发到播放线程（异步，不等待）。供外部跨线程调用方使用。 */
  fun runOnPlaybackThread(action: () -> Unit) {
    if (onPlaybackLooper()) action() else playbackHandler.post(action)
  }

  /**
   * 在播放线程执行并同步返回结果：播放线程内联直调，其它线程 latch 等待。
   * 仅顶层入口使用；播放线程内部链路禁止经此跨线程重入（本实现无跨线程阻塞点，无死锁风险）。
   */
  private fun <T> onPlaybackThread(block: () -> T): T {
    if (onPlaybackLooper()) return block()
    val latch = CountDownLatch(1)
    var result: T? = null
    var error: Throwable? = null
    playbackHandler.post {
      try {
        result = block()
      } catch (t: Throwable) {
        error = t
      } finally {
        latch.countDown()
      }
    }
    if (!latch.await(10, TimeUnit.SECONDS)) {
      throw IllegalStateException("playback thread dispatch timeout")
    }
    error?.let { throw it }
    @Suppress("UNCHECKED_CAST")
    return result as T
  }

  @Synchronized
  private fun ensureInitialized() {
    if (player != null && session != null) {
      registerAudioBecomingNoisyReceiver()
      return
    }

    ensureNotificationChannel(appContext)

    val renderersFactory =
      object : DefaultRenderersFactory(appContext) {
        override fun buildAudioSink(
          context: Context,
          enableFloatOutput: Boolean,
          enableAudioTrackPlaybackParams: Boolean,
        ): AudioSink {
          val bufferSizeProvider =
            DefaultAudioTrackBufferSizeProvider
              .Builder()
              .setMinPcmBufferDurationUs(AUDIO_TRACK_MIN_BUFFER_US)
              .setMaxPcmBufferDurationUs(AUDIO_TRACK_MAX_BUFFER_US)
              .setPcmBufferMultiplicationFactor(AUDIO_TRACK_BUFFER_MULTIPLIER)
              .build()
          return DefaultAudioSink
            .Builder(context)
            .setEnableFloatOutput(enableFloatOutput)
            .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
            .setAudioProcessors(arrayOf(fftAudioProcessor, eqAudioProcessor))
            .setAudioTrackBufferSizeProvider(bufferSizeProvider)
            .build()
        }
      }

    val cachedFactory = AudioCacheProvider.buildCachedDataSourceFactory(appContext)
    val mediaSourceFactory =
      DefaultMediaSourceFactory(
        cachedFactory,
        DefaultExtractorsFactory()
          .setConstantBitrateSeekingEnabled(true)
          .setConstantBitrateSeekingAlwaysEnabled(true),
      ).setLoadErrorHandlingPolicy(createLoadErrorHandlingPolicy())

    // 官方预加载集成：同一 Builder 构建 DefaultPreloadManager 与 ExoPlayer，
    // 共享 mediaSourceFactory/renderersFactory/trackSelector/allocator/bandwidthMeter，
    // 使 player.setMediaSource 能复用预加载好的 PreloadMediaSource（timeline/tracks/SampleQueue）。
    // 播放线程由 preloadLooperProvider 提供（禁止主线程），所有引擎交互已在播放线程收口。
    // DefaultPreloadManager.buildExoPlayer 会用 Builder 自带的 LoadControl 覆盖 ExoPlayer.Builder 上的实例，
    // 必须在 preloadManagerBuilder 上显式传入同一个 LoadControl 才能生效。
    // prioritizeTimeOverSizeThresholds=true：预载与播放共享 allocator 时分配块字节数会包含非当前播放期的占用，
    // 按字节上限限流会出现已分配块达到 12.5MB 但缓冲时长不足 0.5s 而停加载的情况（FLAC 断粮欠流），故只按缓冲时长阈值调度。
    val loadControl =
      DefaultLoadControl
        .Builder()
        // 起播/欠流重缓冲门槛从默认 2.5s/5s 收敛，缩短弱网下的无声等待；最大缓冲仍保留 50s
        .setBufferDurationsMs(
          LOAD_CONTROL_MIN_BUFFER_MS,
          LOAD_CONTROL_MAX_BUFFER_MS,
          LOAD_CONTROL_BUFFER_FOR_PLAYBACK_MS,
          LOAD_CONTROL_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS,
        ).setPrioritizeTimeOverSizeThresholds(true)
        .build()
    val preloadManagerBuilder =
      DefaultPreloadManager
        .Builder(appContext, preloadTargetStatusControl)
        .setMediaSourceFactory(mediaSourceFactory)
        .setRenderersFactory(renderersFactory)
        .setLoadControl(loadControl)
        .setPreloadLooper(playbackThread.looper)

    preloadManager = preloadManagerBuilder.build()
    preloadManager?.addListener(
      object : PreloadManagerListener {
        override fun onError(exception: PreloadException) {
          if (exception.mediaItem == preloadedNextItem) {
            // 预载遇到失效直链或异常时摘除失败的 MediaSource，保留 preloadedNextUrl 避免同一旧链接被反复重新入队
            preloadManager?.remove(exception.mediaItem)
            preloadedNextItem = null
            preloadedNextGeneration = 0L
          }
        }
      },
    )
    val newPlayer =
      preloadManagerBuilder.buildExoPlayer(
        ExoPlayer
          .Builder(appContext, renderersFactory)
          .setLoadControl(loadControl)
          .setAudioAttributes(
            AudioAttributes
              .Builder()
              .setUsage(C.USAGE_MEDIA)
              .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
              .build(),
            !allowMixWithOthers,
          ).setHandleAudioBecomingNoisy(false)
          .setWakeMode(C.WAKE_MODE_NETWORK),
      )

    newPlayer.addAnalyticsListener(
      object : AnalyticsListener {
        override fun onAudioInputFormatChanged(
          eventTime: AnalyticsListener.EventTime,
          format: Format,
          decoderReuseEvaluation: DecoderReuseEvaluation?,
        ) {
          val currentPlayer = player ?: return
          val eventMediaItemTag =
            if (!eventTime.timeline.isEmpty && eventTime.windowIndex in 0 until eventTime.timeline.windowCount) {
              val window = eventTime.timeline.getWindow(eventTime.windowIndex, analyticsTimelineWindow)
              window.mediaItem.localConfiguration?.tag
            } else {
              null
            }
          val guard =
            AudioInputFormatGuard(
              eventMediaPeriodId = eventTime.mediaPeriodId,
              currentMediaPeriodId = eventTime.currentMediaPeriodId,
              windowIndexMatches = eventTime.windowIndex == currentPlayer.currentMediaItemIndex,
              eventMediaItemTag = eventMediaItemTag,
              currentMediaItemTag = currentPlayer.currentMediaItem?.localConfiguration?.tag,
            )
          if (!shouldAcceptAudioInputFormat(guard, currentPlaybackGeneration)) return
          handleDecodedAudioFormat(format, currentPlaybackGeneration)
        }

        override fun onAudioTrackInitialized(
          eventTime: AnalyticsListener.EventTime,
          audioTrackConfig: AudioSink.AudioTrackConfig,
        ) {
          audioTrackBufferSizeBytes = audioTrackConfig.bufferSize
          audioTrackSampleRate = audioTrackConfig.sampleRate
          Log.i(
            TAG,
            "audio track init: rate=${audioTrackConfig.sampleRate} buffer=${audioTrackConfig.bufferSize}B " +
              "encoding=${audioTrackConfig.encoding} offload=${audioTrackConfig.offload}",
          )
        }

        override fun onAudioUnderrun(
          eventTime: AnalyticsListener.EventTime,
          bufferSize: Int,
          bufferSizeMs: Long,
          elapsedSinceLastFeedMs: Long,
        ) {
          audioUnderrunCount++
          lastAudioUnderrunAtMs = SystemClock.elapsedRealtime()
          Log.w(
            TAG,
            "audio underrun #$audioUnderrunCount buffer=${bufferSize}B/${bufferSizeMs}ms " +
              "sinceLastFeed=${elapsedSinceLastFeedMs}ms",
          )
        }
      },
    )

    newPlayer.addListener(
      object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
          if (playbackState == Player.STATE_ENDED) {
            stopProgressUpdates()
            cancelBufferingWatchdog()
            PlaybackBandwidthLimiter.setPlaybackBuffering(false)
            // 注意：handleAutoAdvanceOnEnded 如果返回了 true，意味着 Java 层已经发起了自动下一曲的解析或切换
            if (!handleAutoAdvanceOnEnded()) {
              emitEnded()
            }
          } else if (playbackState == Player.STATE_READY || playbackState == Player.STATE_BUFFERING) {
            startProgressUpdates()
            // 缓冲期带宽最紧张：后台缓存/预取下载必须完全让路，否则会把播放缓冲抽干
            PlaybackBandwidthLimiter.setPlaybackBuffering(playbackState == Player.STATE_BUFFERING)
            if (playbackState == Player.STATE_READY) {
              cancelBufferingWatchdog()
              calibrateDurationFromPlayer()
              val activePlayer = player
              if (activePlayer != null &&
                currentPlaybackGeneration > 0L &&
                activePlayer.currentMediaItem?.localConfiguration?.tag == currentPlaybackGeneration
              ) {
                activePlayer.audioFormat?.let { handleDecodedAudioFormat(it, currentPlaybackGeneration) }
              }
              // seek 收敛期间摘下的下一曲预载在缓冲补齐后重建（内部按 URL 判重，无变化即返回）
              scheduleNextTrackPreload()
            } else {
              // 缓冲期先摘掉下一曲预载，给当前播放流让出带宽与连接；READY 后自动重建
              releaseNextTrackPreload()
              startBufferingWatchdog()
            }
          }
          updateNotification()
          emitPlaybackState(true)
        }

        override fun onPlaybackSuppressionReasonChanged(playbackSuppressionReason: Int) {
          eventLog.record(
            "suppression=${PlaybackEventLog.playbackSuppressionReasonName(playbackSuppressionReason)}",
          )
        }

        override fun onPlayWhenReadyChanged(
          playWhenReady: Boolean,
          reason: Int,
        ) {
          val suppressionReason = player?.playbackSuppressionReason ?: Player.PLAYBACK_SUPPRESSION_REASON_NONE
          eventLog.record(
            "playWhenReady=$playWhenReady reason=${PlaybackEventLog.playWhenReadyChangeReasonName(reason)} " +
              "state=${playerStateName(player?.playbackState ?: Player.STATE_IDLE)} " +
              "suppress=${PlaybackEventLog.playbackSuppressionReasonName(suppressionReason)}",
          )
          // 界面暂停、通知栏/耳机暂停、音频焦点丢失均会经过此回调，立即作废在途恢复与普通 FM 续池并保留可接续的过期刷新上下文；
          // 永久失焦/拔耳机/远端暂停等非内部等待 FGS 原因还需撤销在途普通解析任务的自动起播意图
          if (!playWhenReady) {
            fmRefillState.cancelOnPause()
            cancelPendingRecovery(fromPause = true)
            if (shouldCancelPendingResolveOnPlayWhenReadyFalse(reason)) {
              clearDeferredPlaybackStart()
              pendingResolveTarget?.preloadOnly = true
            }
          } else if (player?.playbackState == Player.STATE_IDLE) {
            resumeInterruptedExpireRecoveryIfNeeded(requestPlayWhenReady = false)
          }
          // 临时失焦转永久失焦时 isPlaying 可能原本已是 false，此处主动刷新通知与 FGS 宽限期调度
          updateNotification()
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
          if (isPlaying) {
            trackStartedPlaying = true
            recoveryInFlight = false
            pausedExpireRecovery = null
            if (urlExpireRetried && urlExpireRecoveredAtMs == 0L) {
              urlExpireRecoveredAtMs = SystemClock.elapsedRealtime()
            }
            startProgressUpdates()
            // 预载曲目首次出声：通知前端补记播放历史（所有起播入口都汇合于此）
            val pendingSongId = pendingHistorySongId
            if (pendingSongId > 0L) {
              pendingHistorySongId = 0L
              emitCustomAction("trackPlayed", pendingSongId, null, null, null, true, null)
            }
            // 暂停态切音质 / 冷启动预载曲目真正开播后补调落盘缓存
            val pendingCacheTrack = pendingSongCacheTrack
            if (pendingCacheTrack != null) {
              pendingSongCacheTrack = null
              if (pendingCacheTrack.url == currentSource &&
                pendingCacheTrack.trackKey() == currentMetadata.trackKey()
              ) {
                scheduleSongCacheDownload(pendingCacheTrack)
              }
            }
          }
          refreshCurrentMediaItemMetadata()
          updateMediaSessionButtons()
          updateNotification()
          emitPlaybackState(true)
        }

        override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) {
          // MediaSession 控制器可绕过 setRate 直接改速（ForwardingPlayer 默认转发），
          // 此处同步线程外插值时钟依赖的速率缓存与锚点，避免歌词时钟按旧速率推进
          cachedPlaybackRate = playbackParameters.speed
          updateLastKnownPosition(max(0L, player?.currentPosition ?: lastKnownPositionMs))
          mainLyricClockListener?.invoke()
        }

        override fun onPositionDiscontinuity(
          oldPosition: Player.PositionInfo,
          newPosition: Player.PositionInfo,
          reason: Int,
        ) {
          if (reason == Player.DISCONTINUITY_REASON_SEEK ||
            reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION ||
            reason == Player.DISCONTINUITY_REASON_SEEK_ADJUSTMENT
          ) {
            emitProgressChanged(max(0L, newPosition.positionMs), true, true)
            updateNotification()
            emitPlaybackState(true)
          }
        }

        override fun onPlayerError(error: PlaybackException) {
          eventLog.record(
            "playerError code=${error.errorCode} cause=${error.cause?.javaClass?.simpleName ?: "none"} " +
              "pwr=${newPlayer.playWhenReady} rec=$recoveryInFlight",
          )
          if (recoveryInFlight) return
          if (shouldClearDeferredOnTerminalPlayerError(recoveryInFlight, remoteMode, newPlayer.playWhenReady)) {
            // 等待 FGS 挂接期间以 playWhenReady=false prepare() 发生终局错误时，同步取消延迟起播，
            // 防止随后 Service 挂接后仍消费旧起播意图重试失效流
            clearDeferredPlaybackStart()
            emitError(error.errorCode, error.message)
            updateNotification()
            return
          }
          if (tryHandleUrlExpireRetry(error)) return
          if (rebuildAfterStuckBuffering(error)) return
          if (recoverCurrentTrackAfterError(error)) return
          handlePlaybackFailure(error.errorCode, error.message)
        }
      },
    )

    player = newPlayer
    // 诊断：启动播放停滞检测
    playbackHandler.removeCallbacks(stallDiagRunnable)
    playbackHandler.postDelayed(stallDiagRunnable, STALL_DIAG_INTERVAL_MS)

    sessionPlayer =
      object : ForwardingPlayer(newPlayer) {
        override fun getAvailableCommands(): Player.Commands =
          Player.Commands
            .Builder()
            .addAll(super.getAvailableCommands())
            .add(Player.COMMAND_SEEK_TO_NEXT)
            .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
            .add(Player.COMMAND_SEEK_TO_PREVIOUS)
            .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
            .removeIf(Player.COMMAND_GET_TIMELINE, shouldSuppressCarQueueIndex())
            .build()

        override fun isCommandAvailable(command: Int): Boolean = getAvailableCommands().contains(command)

        override fun seekToPrevious() {
          handleSessionAction(PlaybackConstants.ACTION_PREVIOUS)
        }

        override fun seekToPreviousMediaItem() {
          handleSessionAction(PlaybackConstants.ACTION_PREVIOUS)
        }

        override fun seekToNext() {
          handleSessionAction(PlaybackConstants.ACTION_NEXT)
        }

        override fun seekToNextMediaItem() {
          handleSessionAction(PlaybackConstants.ACTION_NEXT)
        }

        // 房间模式下系统媒体控件（锁屏、车载等）不得直接驱动引擎，统一上送 JS 走房间指令
        override fun play() {
          if (togetherRoomMode) {
            emitCustomAction("play", null, null, null, null, true, null)
            return
          }
          runOnPlaybackThread { playInternal() }
        }

        override fun pause() {
          eventLog.record("sessionPause")
          if (togetherRoomMode) {
            emitCustomAction("pause", null, null, null, null, true, null)
            return
          }
          runOnPlaybackThread {
            clearDeferredPlaybackStart()
            fmRefillState.cancelOnPause()
            pendingResolveTarget?.preloadOnly = true
            player?.pause()
            updateNotification()
          }
        }

        override fun setPlayWhenReady(playWhenReady: Boolean) {
          if (playWhenReady) {
            play()
          } else {
            pause()
          }
        }

        override fun stop() {
          runOnPlaybackThread {
            clearDeferredPlaybackStart()
            pendingResolveTarget = null
            resolveTokenCounter.incrementAndGet()
            fmRefillState.reset()
            cancelPendingRecovery()
            player?.pause()
            player?.stop()
            updateNotification()
          }
        }

        override fun seekTo(positionMs: Long) {
          if (togetherRoomMode) {
            emitRoomSeek(positionMs)
            return
          }
          cancelPendingRecovery()
          super.seekTo(positionMs)
        }
      }

    session =
      MediaSession
        .Builder(appContext, sessionPlayer!!)
        .setSessionActivity(buildContentIntent())
        .setCallback(mediaSessionCallback)
        .setCustomLayout(buildCustomLayout())
        .setMediaButtonPreferences(buildMediaButtonPreferences())
        .setPeriodicPositionUpdateEnabled(true)
        .build()

    updateMediaSessionButtons()
    coverBitmap = BitmapFactory.decodeResource(appContext.resources, R.mipmap.ic_launcher)
    coverArtworkBytes = encodeArtworkBytes(coverBitmap)
    registerAudioBecomingNoisyReceiver()
  }

  /**
   * 注册音频变嘈杂（耳机/蓝牙断连）广播接收器，仅在 pauseOnDeviceSwitch 开启时暂停播放
   */
  private fun registerAudioBecomingNoisyReceiver() {
    if (audioBecomingNoisyReceiver != null) return
    val receiver =
      object : BroadcastReceiver() {
        override fun onReceive(
          context: Context?,
          intent: Intent?,
        ) {
          if (intent?.action != AudioManager.ACTION_AUDIO_BECOMING_NOISY) return
          if (!pauseOnDeviceSwitch) return
          val currentReceiver = this
          playbackHandler.post {
            val p = player
            val shouldPause =
              shouldPauseForBecomingNoisy(
                enabled = pauseOnDeviceSwitch,
                receiverMatches = audioBecomingNoisyReceiver === currentReceiver,
                hasPlayer = p != null,
                playWhenReady = p?.playWhenReady == true,
                playbackState = p?.playbackState ?: Player.STATE_IDLE,
                pendingPreloadOnly = pendingResolveTarget?.preloadOnly,
                recovering = recoveryInFlight,
                fmRefillPending = fmRefillState.inFlight,
                deferredPlayPending = deferredPlayback.isPending(),
              )
            eventLog.record("becomingNoisy enabled=$pauseOnDeviceSwitch pause=$shouldPause")
            if (shouldPause) pauseInternal()
          }
        }
      }
    val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      appContext.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
    } else {
      appContext.registerReceiver(receiver, filter)
    }
    audioBecomingNoisyReceiver = receiver
  }

  /**
   * 注销音频变嘈杂广播接收器
   */
  private fun unregisterAudioBecomingNoisyReceiver() {
    val receiver = audioBecomingNoisyReceiver ?: return
    try {
      appContext.unregisterReceiver(receiver)
    } catch (e: Exception) {
      Log.w(TAG, "unregisterAudioBecomingNoisyReceiver failed", e)
    }
    audioBecomingNoisyReceiver = null
  }

  private fun calibrateDurationFromPlayer() {
    val p = player ?: return
    if (currentSource.isEmpty()) return
    val realDurationMs = p.duration
    if (realDurationMs == C.TIME_UNSET || realDurationMs <= 0L) return

    val stabilityThresholdMs = 1000L
    if (currentSource == durationCalibratedForSource &&
      Math.abs(realDurationMs - currentMetadata.durationMs) <= stabilityThresholdMs
    ) {
      return
    }
    durationCalibratedForSource = currentSource
    if (Math.abs(realDurationMs - currentMetadata.durationMs) <= 500L) {
      return
    }
    currentMetadata.durationMs = realDurationMs
    refreshCurrentMediaItemMetadata()
  }

  private fun encodeArtworkBytes(bitmap: Bitmap?): ByteArray? {
    if (bitmap == null) return null
    try {
      val baos = ByteArrayOutputStream()
      if (bitmap.compress(Bitmap.CompressFormat.JPEG, 90, baos)) {
        return baos.toByteArray()
      }
    } catch (e: Exception) {
      Log.w(TAG, "encodeArtworkBytes failed", e)
    }
    return null
  }

  private fun ensureServiceRunning(): Boolean {
    if (serviceStarted && service != null) return true
    val now = SystemClock.elapsedRealtime()
    if (serviceStartRequestedAtMs > 0L && now - serviceStartRequestedAtMs < FGS_START_DEDUPE_MS) {
      return true
    }
    val intent = Intent(appContext, PlaybackService::class.java)
    return try {
      ContextCompat.startForegroundService(appContext, intent)
      serviceStartRequestedAtMs = now
      true
    } catch (error: IllegalStateException) {
      if (!isForegroundServiceStartNotAllowed(error)) throw error
      serviceStartRequestedAtMs = 0L
      Log.w(TAG, "Failed to start foreground playback service from background", error)
      eventLog.record("fgs startService blocked")
      false
    } catch (error: SecurityException) {
      serviceStartRequestedAtMs = 0L
      Log.w(TAG, "Failed to start foreground playback service", error)
      false
    }
  }

  /**
   * 播放/恢复前先确保前台服务就位（Android 15+ 后台无活动 FGS 时申请音频焦点可能直接失败）。
   * 区分三种状态：已就绪（READY）、正在异步启动 Service（STARTING）、系统拒绝启动（BLOCKED）。
   */
  private fun ensureForegroundForPlayback(): ForegroundStartStatus {
    val activeService = service
    if (activeService != null) {
      cancelPendingForegroundDetach()
      if (foregroundActive) return ForegroundStartStatus.READY
      return try {
        activeService.startForeground(PlaybackConstants.NOTIFICATION_ID, buildNotification())
        foregroundActive = true
        eventLog.record("fgs restored before play")
        ForegroundStartStatus.READY
      } catch (error: SecurityException) {
        Log.w(TAG, "Failed to restore foreground service before playback", error)
        ForegroundStartStatus.BLOCKED
      } catch (error: IllegalStateException) {
        if (!isForegroundServiceStartNotAllowed(error)) throw error
        Log.w(TAG, "Failed to restore foreground service before playback from background", error)
        foregroundActive = false
        eventLog.record("fgs startForeground blocked before play")
        ForegroundStartStatus.BLOCKED
      }
    }
    return if (ensureServiceRunning()) ForegroundStartStatus.STARTING else ForegroundStartStatus.BLOCKED
  }

  private fun prepareForegroundForPlaybackStart(): PlaybackStartAction =
    resolvePlaybackStartAction(
      foregroundStatus = ensureForegroundForPlayback(),
      appInForeground = appInForeground,
      allowMixWithOthers = allowMixWithOthers,
    )

  /**
   * 后台且 Service 尚未挂接时暂存起播意图并立即返回（绝不阻塞等待 Service 创建，避免主线程广播接收器死锁）；
   * 待 PlaybackService.onCreate 完成 startForeground 并回attachServiceInternal 后再按代际校验续播。
   */
  private fun deferPlaybackStartUntilServiceAttach(reason: String) {
    deferredPlayback.defer(
      PendingDeferredPlayback(
        reason = reason,
        playbackGeneration = currentPlaybackGeneration,
        trackKey = currentMetadata.trackKey(),
        source = currentSource,
        resolveToken = resolveTokenCounter.get(),
        togetherRoomMode = togetherRoomMode,
      ),
    )
    eventLog.record("play deferred waiting fgs reason=$reason")
  }

  private fun clearDeferredPlaybackStart() {
    deferredPlayback.cancel()
  }

  private fun ensureActivePlaybackGeneration(): Long {
    if (currentPlaybackGeneration <= 0L) {
      currentPlaybackGeneration = playbackGenerationCounter.incrementAndGet()
    }
    return currentPlaybackGeneration
  }

  /**
   * 纯函数构造 MediaItem：与 currentMetadata/player 状态解耦。
   * 预加载复用按 URL 命中（见 startTrackFromState），item 本身保持确定性构造。
   */
  private fun buildMediaItem(
    url: String?,
    metadata: TrackMetadata,
    tag: Any? = null,
  ): MediaItem {
    val builder = MediaItem.Builder()
    if (!url.isNullOrEmpty()) {
      val uri = Uri.parse(url)
      builder.setUri(uri)
      if ("content" == uri.scheme) {
        resolveContentMimeType(uri)?.let { builder.setMimeType(it) }
      }
    }
    if (tag != null) {
      builder.setTag(tag)
    }
    builder.setMediaMetadata(buildMediaMetadata(metadata))
    return builder.build()
  }

  private fun resolveContentMimeType(uri: Uri): String? {
    val key = uri.toString()
    val cached = contentMimeCache[key]
    if (cached != null) {
      return if (cached.isEmpty()) null else cached
    }
    return try {
      val resolver = appContext.contentResolver
      val mime = resolver.getType(uri)
      contentMimeCache[key] = mime ?: ""
      mime
    } catch (error: Exception) {
      Log.w(TAG, "resolveContentMimeType failed", error)
      contentMimeCache[key] = ""
      null
    }
  }

  /**
   * 车机队列索引：仅在车载歌词替换会话歌名/歌手时抑制 `COMMAND_GET_TIMELINE`。
   *
   * AOSP `MediaPlayerWrapper.isMetadataSynced()` 要求队列当前项 title/artist
   * 与会话 metadata 完全一致才放行更新，否则只调度 2s 兜底超时；播放中进度
   * 高频刷新会不断重置该超时，元数据永远到不了车机。车载歌词生效时会把
   * title/artist 替换为歌词与「歌名 · 歌手」，必须置空 queueIndex（null 直接放行）；
   * 播放但暂无歌词行（前奏/纯音乐）或暂停态仍保留真实索引，维持队列高亮与歌名。
   */
  private fun shouldSuppressCarQueueIndex(): Boolean = carLyricState.titleFor(isPlaybackIntentPlaying()) != null

  /** 车机标题：播放意图为播放且已有歌词行时用歌词行替换歌名，暂停时保留真实歌名 */
  private fun effectiveMediaTitle(metadata: TrackMetadata): String = carLyricState.titleFor(isPlaybackIntentPlaying()) ?: metadata.title

  private fun buildMediaMetadata(metadata: TrackMetadata): MediaMetadata {
    val builder = MediaMetadata.Builder()
    val carLyricLine = carLyricState.titleFor(isPlaybackIntentPlaying())
    val title = carLyricLine ?: metadata.title
    if (title.isNotEmpty()) builder.setTitle(title)
    // 车载歌词生效时 AVRCP 的 ARTIST 位改发「歌名 · 歌手」：TITLE 已被歌词占用，
    // 车机只剩这一行能承载歌名，否则屏幕上只剩歌词与专辑
    val artist =
      when {
        carLyricLine == null -> metadata.artist
        metadata.artist.isEmpty() -> metadata.title
        else -> "${metadata.title} · ${metadata.artist}"
      }
    if (artist.isNotEmpty()) builder.setArtist(artist)
    if (metadata.album.isNotEmpty()) builder.setAlbumTitle(metadata.album)

    val resolvedDurationMs = metadata.durationMs
    if (resolvedDurationMs > 0L) builder.setDurationMs(resolvedDurationMs)

    val artworkUrl = normalizeMediaUrl(metadata.coverUrl)
    if (!artworkUrl.isNullOrEmpty() && !artworkUrl.startsWith("blob:")) {
      try {
        builder.setArtworkUri(Uri.parse(artworkUrl))
      } catch (ignored: Exception) {
      }
    }
    coverArtworkBytes?.let {
      builder.setArtworkData(it, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
    }
    return builder.build()
  }

  private fun refreshCurrentMediaItemMetadata() {
    val p = player ?: return
    val current = p.currentMediaItem ?: return
    try {
      val metadata = buildMediaMetadata(currentMetadata)
      // 元数据没变就不重建媒体项：replaceMediaItem 会重建音源并让 isPlaying 短暂抖动
      if (metadata == current.mediaMetadata) return
      val updated = current.buildUpon().setMediaMetadata(metadata).build()
      val index = p.currentMediaItemIndex
      if (index in 0 until p.mediaItemCount) {
        p.replaceMediaItem(index, updated)
      }
    } catch (e: Exception) {
      Log.w(TAG, "refreshCurrentMediaItemMetadata failed", e)
    }
  }

  private fun handleAutoAdvanceOnEnded(): Boolean {
    // 房间模式下续播由房间状态机决定（房主优先、房员等待），原生不得自行切歌
    if (togetherRoomMode) return false
    val next = playbackQueue.advanceRaw(true)
    if (next != null) {
      resolveAndPlayAsync(next, "auto", true, 5)
      return true
    }
    if (personalFmMode) {
      requestFmRefill("auto")
      return true
    }
    return false
  }

  /**
   * 解析并播放下一首；解析失败时按方向继续跳曲，重试耗尽后停止播放并上报错误
   * （切歌权威全原生，不再委托 JS）。
   */
  private fun resolveAndPlayAsync(
    next: PlaybackQueue.Track?,
    source: String,
    forward: Boolean,
    remainAttempts: Int,
    recoveryGen: Long? = null,
  ) = resolveAndPlayAsync(next, AdvancePolicy(source, forward, remainAttempts, recoveryGen), preloadOnly = false)

  private fun invalidatePendingResolveTarget() {
    if (pendingResolveTarget != null) {
      pendingResolveTarget = null
      resolveTokenCounter.incrementAndGet()
    }
  }

  private fun resolveAndPlayAsync(
    next: PlaybackQueue.Track?,
    policy: AdvancePolicy,
    preloadOnly: Boolean = false,
  ) {
    val source = policy.source
    val forward = policy.forward
    val remainAttempts = policy.remainAttempts
    val recoveryGen = policy.recoveryGen
    if (next == null) {
      invalidatePendingResolveTarget()
      if (forward && personalFmMode) {
        requestFmRefill(source, recoveryGen)
      } else if (recoveryGen != null) {
        stopAndEmitResolveFailure()
      } else {
        Log.w(TAG, "resolveAndPlayAsync terminal: no playable track, source=$source")
        // 终局无曲可播必须上抛 error：前端可能仍在等 trackChanged，trackLoading 只能靠事件复位
        emitError(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "no playable track: $source")
        updateNotification()
      }
      return
    }
    // 失败兜底绕回原曲时直接终止，避免单曲队列反复装载同一失效地址
    if (recoveryGen != null && isFailedTrack(next)) {
      invalidatePendingResolveTarget()
      stopAndEmitResolveFailure()
      return
    }
    if (next.playable()) {
      if (preloadOnly) {
        preloadFromQueue(next, source, 0L)
      } else {
        playFromQueue(next, source)
      }
      prefetchUpcomingUrls()
      return
    }
    if (remainAttempts <= 0) {
      invalidatePendingResolveTarget()
      stopAndEmitResolveFailure()
      return
    }

    val target = next
    val myToken = resolveTokenCounter.incrementAndGet()
    val levelSnapshot = urlResolver.currentSongLevelRaw()
    val pending =
      PendingResolveTarget.Advance(
        token = myToken,
        queueIndex = playbackQueue.getCurrentIndex(),
        trackKey = target.trackKey(),
        policy = policy,
        preloadOnly = preloadOnly,
      )
    pendingResolveTarget = pending
    updateNotification()
    urlResolver.submitResolve(target) { url ->
      playbackHandler.post {
        if (
          !shouldAcceptPendingResolveCallback(
            callbackToken = myToken,
            currentToken = resolveTokenCounter.get(),
            callbackTargetMatches = pendingResolveTarget === pending,
          )
        ) {
          return@post
        }
        val livePreloadOnly = pending.preloadOnly
        pendingResolveTarget = null
        if (recoveryGen != null && !canContinueAdvance(recoveryGen)) {
          recoveryInFlight = false
          updateNotification()
          return@post
        }
        if (url != null) {
          target.url = url
          target.resolvedSongLevelRaw = levelSnapshot
          playbackQueue.updateTrackUrl(target, url, levelSnapshot)
          if (livePreloadOnly) {
            preloadFromQueue(target, source, 0L)
          } else {
            playFromQueue(target, source)
          }
          prefetchUpcomingUrls()
        } else if (livePreloadOnly) {
          Log.w(TAG, "resolveAndPlayAsync failed while paused, stop auto skip: source=$source")
          emitError(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "resolve failed while paused: $source")
          updateNotification()
        } else if (forward) {
          Log.w(TAG, "resolveAndPlayAsync failed, skip forward")
          val again = playbackQueue.advanceRaw(false)
          resolveAndPlayAsync(again, policy.copy(forward = true, remainAttempts = remainAttempts - 1))
        } else {
          Log.w(TAG, "resolveAndPlayAsync failed, skip backward")
          val again = playbackQueue.backRaw()
          resolveAndPlayAsync(again, policy.copy(forward = false, remainAttempts = remainAttempts - 1))
        }
      }
    }
  }

  /** 解析重试耗尽的终局：暂停播放并经 error 事件上抛，JS 仅做 UI 提示。 */
  private fun stopAndEmitResolveFailure() {
    clearDeferredPlaybackStart()
    fmRefillState.onFailure()
    cancelPendingRecovery()
    eventLog.record("resolveExhausted pause")
    Log.w(TAG, "resolve exhausted, stop playback")
    try {
      player?.pause()
    } catch (ignored: Exception) {
    }
    emitPlaybackState(true)
    emitError(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "resolve failed after retries")
    updateNotification()
  }

  private fun prefetchUpcomingUrls() {
    val resolvedUrls = playbackQueue.peekUpcomingResolvedUrls(2)
    for (url in resolvedUrls) {
      AudioCacheProvider.prefetchUrl(appContext, url)
    }

    val upcoming = playbackQueue.peekUpcomingUnresolved(3)
    for (t in upcoming) {
      urlResolver.prefetchAsync(t, playbackQueue) {
        val resolvedUrl = playbackQueue.findUrlForTrack(t)
        if (!resolvedUrl.isNullOrEmpty()) {
          AudioCacheProvider.prefetchUrl(appContext, resolvedUrl)
        }
        // 池线程回调：下一曲 URL 就绪后重排预载
        runOnPlaybackThread { scheduleNextTrackPreload() }
      }
    }
    scheduleNextTrackPreload()
  }

  /**
   * 预加载下一曲：URL 就绪后注册进 DefaultPreloadManager（预载开头 10s），
   * 起播时按 URL 命中并复用准备好的 PreloadMediaSource，切歌免首帧缓冲。
   */
  private fun scheduleNextTrackPreload() {
    val manager = preloadManager ?: return
    val next = playbackQueue.peekUpcomingTracks(1).firstOrNull { it.playable() }
    val nextUrl = next?.url
    if (nextUrl != null && nextUrl == preloadedNextUrl) return
    preloadedNextItem?.let { manager.remove(it) }
    preloadedNextItem = null
    preloadedNextUrl = nextUrl
    preloadedNextGeneration = 0L
    if (next != null && !nextUrl.isNullOrEmpty()) {
      val preloadGen = playbackGenerationCounter.incrementAndGet()
      val item = buildMediaItem(nextUrl, trackToMetadata(next), preloadGen)
      preloadedNextItem = item
      preloadedNextGeneration = preloadGen
      manager.add(item, 0)
      manager.invalidate()
    }
  }

  /** 摘除下一曲预载（seek 收敛 / 错误自救共用）；后续由 READY 分支重建，避免预载与播放侧争加载资源。 */
  private fun releaseNextTrackPreload() {
    val item = preloadedNextItem ?: return
    preloadManager?.remove(item)
    preloadedNextItem = null
    preloadedNextUrl = null
    preloadedNextGeneration = 0L
  }

  /**
   * 只把曲目装载进原生播放器并定位到 positionMs，保持暂停态。
   *
   * 冷启动且未开启自动播放时用：若什么都不装，用户点播放键时 play() 作用于空播放器，
   * 表现为「进去后播不了当前歌，得切一下歌」。装好之后点播放即可直接出声。
   */
  private fun preloadFromQueue(
    track: PlaybackQueue.Track?,
    source: String,
    positionMs: Long,
  ) {
    if (track == null || !track.playable()) return
    pendingResolveTarget = null
    resolveTokenCounter.incrementAndGet()
    fmRefillState.reset()
    bufferingRecoveries = 0
    bufferingRecoveryAnchorMs = -1L
    stallErrorEmitted = false
    cancelBufferingWatchdog()
    stuckRebuildDone = false
    resetRecoveryState()
    cancelSongCacheDownload()
    pendingHistorySongId = track.songId

    val metadata = trackToMetadata(track)
    startTrackFromState(track.url, metadata, track.liked, autoPlay = false, startPositionMs = positionMs)
    pendingSongCacheTrack = track.copy()

    plugin?.let {
      val payload = JSObject()
      payload.put("action", "trackChanged")
      payload.put("success", true)
      // 标记为预载：曲目并未真正播放，前端据此不计入播放历史
      payload.put("preload", true)
      payload.put("playbackGeneration", currentPlaybackGeneration)
      payload.put("songId", track.songId)
      payload.put("playListIndex", track.playListIndex)
      payload.put("source", source)
      payload.put("liked", track.liked)
      payload.put("url", track.url)
      payload.put("title", track.title)
      payload.put("artist", track.artist)
      payload.put("album", track.album)
      payload.put("coverUrl", track.coverUrl)
      payload.put("durationMs", track.durationMs)
      it.emitEvent("customAction", payload, true)
    }
  }

  private fun playFromQueue(
    track: PlaybackQueue.Track?,
    source: String,
    startPositionMs: Long = 0L,
  ) {
    if (track == null || !track.playable()) return
    pendingResolveTarget = null
    resolveTokenCounter.incrementAndGet()
    fmRefillState.reset()
    // 新曲开播：旧缓冲计数与僵死自救标记作废，看门狗由后续 READY/BUFFERING 状态重建
    bufferingRecoveries = 0
    bufferingRecoveryAnchorMs = -1L
    stallErrorEmitted = false
    cancelBufferingWatchdog()
    stuckRebuildDone = false
    resetRecoveryState()
    // 正常切曲自带 trackChanged 记录，旧曲的预载待记标记作废
    pendingHistorySongId = 0L
    // WebView 冻结时切歌由原生完成，上一首歌词行/时间轴立即作废
    carLyricState.clear()

    val metadata = trackToMetadata(track)
    startTrackFromState(track.url, metadata, track.liked, autoPlay = true, startPositionMs = startPositionMs)

    if (personalFmMode && track.songId > 0) {
      markFmPlayed(track.songId)
    }
    scheduleSongCacheDownload(track)

    plugin?.let {
      val payload = JSObject()
      payload.put("action", "trackChanged")
      payload.put("success", true)
      payload.put("playbackGeneration", currentPlaybackGeneration)
      payload.put("songId", track.songId)
      payload.put("playListIndex", track.playListIndex)
      payload.put("source", source)
      payload.put("liked", track.liked)
      payload.put("url", track.url)
      payload.put("title", track.title)
      payload.put("artist", track.artist)
      payload.put("album", track.album)
      payload.put("coverUrl", track.coverUrl)
      payload.put("durationMs", track.durationMs)
      it.emitEvent("customAction", payload, true)
    }
  }

  /**
   * 播放指定索引的曲目（JS 点击任意歌曲入口），原生完成解析与开播。
   *
   * @param index 队列索引
   * @param positionMs 起播进度（恢复播放/热重载场景），0 表示从头播
   */
  fun playIndexAt(
    index: Int,
    positionMs: Long,
    preloadOnly: Boolean = false,
  ) = onPlaybackThread { playIndexAtInternal(index, positionMs, preloadOnly) }

  @Synchronized
  private fun playIndexAtInternal(
    index: Int,
    positionMs: Long,
    preloadOnly: Boolean = false,
  ) {
    ensureInitialized()
    ensureServiceRunning()
    clearDeferredPlaybackStart()
    cancelPendingRecovery()
    val targetIndex = resolvePlayIndexTarget(playbackQueue, personalFmMode, index)
    Log.d(TAG, "playIndexAt index=$index target=$targetIndex positionMs=$positionMs fm=$personalFmMode preload=$preloadOnly")
    val track = playbackQueue.trackAt(targetIndex)
    if (track == null) {
      pendingResolveTarget = null
      resolveTokenCounter.incrementAndGet()
      // 越界必须上抛 error：插件调用仍会正常 resolve，JS 只能靠该事件复位 trackLoading
      Log.w(TAG, "playIndexAt out of bounds: index=$targetIndex size=${playbackQueue.size()}")
      emitError(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "playIndex out of bounds: $targetIndex")
      updateNotification()
      return
    }
    // 锚定游标到目标曲目（FM 重载时 targetIndex 已是对齐后的当前游标，新 FM 队列则锚定 0）
    playbackQueue.setCurrentIndex(targetIndex)
    if (track.playable()) {
      if (preloadOnly) {
        preloadFromQueue(track, "index", positionMs)
      } else {
        playFromQueue(track, "index", positionMs)
      }
      prefetchUpcomingUrls()
      return
    }
    val myToken = resolveTokenCounter.incrementAndGet()
    val levelSnapshot = urlResolver.currentSongLevelRaw()
    val pending =
      PendingResolveTarget.PlayIndex(
        token = myToken,
        queueIndex = targetIndex,
        trackKey = track.trackKey(),
        positionMs = positionMs,
        preloadOnly = preloadOnly,
      )
    pendingResolveTarget = pending
    updateNotification()
    urlResolver.submitResolve(track) { url ->
      playbackHandler.post {
        if (
          !shouldAcceptPendingResolveCallback(
            callbackToken = myToken,
            currentToken = resolveTokenCounter.get(),
            callbackTargetMatches = pendingResolveTarget === pending,
          )
        ) {
          return@post
        }
        val livePreloadOnly = pending.preloadOnly
        pendingResolveTarget = null
        if (url == null) {
          // 预载解析失败不跳曲：跳曲链路会直接开播，违背用户关闭自动播放的意图；
          // 保持空播放器并上抛 error 让前端回 idle，用户主动点播放时再走正常点播兜底
          if (livePreloadOnly) {
            Log.w(TAG, "preload resolve failed, keep player empty: index=$targetIndex")
            emitError(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "preload resolve failed: index=$targetIndex")
            updateNotification()
            return@post
          }
          // 房间歌曲不可播放时暂停并提示，不自动向对方切歌
          if (togetherRoomMode) {
            Log.w(TAG, "room track resolve failed: index=$targetIndex")
            emitError(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, "room track resolve failed: index=$targetIndex")
            updateNotification()
            return@post
          }
          // 点击曲目解析失败：跳下一首（复用既有跳曲链路，重试 4 次）
          val again = playbackQueue.advanceRaw(false)
          resolveAndPlayAsync(again, "index", true, 4)
          return@post
        }
        track.url = url
        track.resolvedSongLevelRaw = levelSnapshot
        playbackQueue.updateTrackUrl(track, url, levelSnapshot)
        if (livePreloadOnly) {
          preloadFromQueue(track, "index", positionMs)
        } else {
          playFromQueue(track, "index", positionMs)
        }
        prefetchUpcomingUrls()
      }
    }
  }

  /**
   * FM 续池：拉取一批个人 FM 曲目追加进队列后继续推进；带护栏防止
   * 解析全失败时的无限续池循环。排除集在主线程快照，拉取在后台线程执行。
   */
  private fun requestFmRefill(
    source: String,
    recoveryGen: Long? = null,
  ) {
    val refillGen =
      when (val result = fmRefillState.tryStart()) {
        is FmRefillStartResult.Started -> result.generation
        FmRefillStartResult.AlreadyInFlight -> {
          Log.d(TAG, "fm refill already in flight, skip duplicate request source=$source")
          updateNotification()
          return
        }
        FmRefillStartResult.Guarded -> {
          Log.w(TAG, "fm refill guarded, give up")
          stopAndEmitResolveFailure()
          return
        }
      }
    Log.d(TAG, "fm refill start, source=$source")
    updateNotification()
    val tokenSnapshot = resolveTokenCounter.get()
    val exclude = playbackQueue.songIdSnapshot() + fmPlayedSongIds
    val baseUrlSnapshot = apiBaseUrl
    val cookieSnapshot = cookie
    networkExecutor.execute {
      val fetched =
        try {
          fmFetcher.fetch(baseUrlSnapshot, cookieSnapshot, exclude)
        } catch (e: Exception) {
          Log.w(TAG, "fm refill fetch exception", e)
          emptyList()
        }
      playbackHandler.post {
        val stale =
          shouldAbortFmRefill(
            refillGen = refillGen,
            currentRefillGen = fmRefillState.generation,
            personalFmMode = personalFmMode,
            recoveryGen = recoveryGen,
            tokenMatches = tokenSnapshot == resolveTokenCounter.get(),
            canContinueRecoveryAdvance = recoveryGen == null || canContinueAdvance(recoveryGen),
          )
        if (stale) {
          fmRefillState.completeStale(refillGen)
          if (recoveryGen != null && recoveryGen == recoveryGeneration) {
            recoveryInFlight = false
          }
          updateNotification()
          return@post
        }
        fmRefillState.completeResult(refillGen)
        if (fetched.isEmpty()) {
          Log.w(TAG, "fm refill empty or failed")
          stopAndEmitResolveFailure()
          return@post
        }
        playbackQueue.append(fetched)
        val next = playbackQueue.advanceRaw(false)
        resolveAndPlayAsync(next, source, true, 5, recoveryGen)
      }
    }
  }

  /** FM 已播集合播种（JS 上下文推送），容量有限。 */
  private fun seedFmPlayed(ids: List<Long>) {
    if (ids.isEmpty()) return
    for (id in ids) {
      if (fmPlayedSongIds.size >= FM_PLAYED_MAX_SIZE && id !in fmPlayedSongIds) {
        val oldest = fmPlayedSongIds.iterator().next()
        fmPlayedSongIds.remove(oldest)
      }
      fmPlayedSongIds.add(id)
    }
  }

  private fun markFmPlayed(songId: Long) {
    if (fmPlayedSongIds.size >= FM_PLAYED_MAX_SIZE && songId !in fmPlayedSongIds) {
      val oldest = fmPlayedSongIds.iterator().next()
      fmPlayedSongIds.remove(oldest)
    }
    fmPlayedSongIds.add(songId)
  }

  /**
   * 播放成功后延迟调度歌曲缓存下载（缓存开启 + 在线 URL 时），
   * 切歌时由 cancelSongCacheDownload 取消上一个。
   */
  private fun scheduleSongCacheDownload(track: PlaybackQueue.Track) {
    cancelSongCacheDownload()
    val url = track.url ?: return
    if (!songCacheEnabled) return
    if (!url.startsWith("http")) return
    val cacheKey = urlResolver.songCacheWriteKeyFor(track, url) ?: return
    val trackKey = track.trackKey()
    val r =
      Runnable {
        if (player?.playbackState == Player.STATE_BUFFERING) {
          Log.d(TAG, "song cache download skipped (buffering) trackKey=$trackKey")
          return@Runnable
        }
        Log.d(TAG, "song cache download start trackKey=$trackKey")
        songCacheExecutor.execute {
          SongCacheFetcher.download(appContext, cacheKey, url)
        }
      }
    pendingSongCacheRunnable = r
    playbackHandler.postDelayed(r, SONG_CACHE_DOWNLOAD_DELAY_MS)
  }

  private fun cancelSongCacheDownload() {
    val r = pendingSongCacheRunnable
    if (r != null) {
      playbackHandler.removeCallbacks(r)
      pendingSongCacheRunnable = null
    }
    pendingSongCacheTrack = null
  }

  /**
   * 从 URL 提取 host 用于 diagnosticLog，避免泄露签名 query。
   */
  private fun sanitizeHostForLog(url: String): String = extractSafeHostForLog(url)

  private fun resetRecoveryState() {
    recoveryGeneration++
    trackStartedPlaying = false
    recoveryInFlight = false
    fallbackReloadDone = false
    failedOfficialUrl = null
    nativeRecoveryTrackKey = ""
    nativeRecoveryAttempts = 0
    urlExpireRetried = false
    urlExpireRetriedTrackKey = ""
    urlExpireRecoveredAtMs = 0L
    inFlightExpireRecovery = null
    pausedExpireRecovery = null
  }

  private fun cancelPendingRecovery(fromPause: Boolean = false) {
    if (fromPause && recoveryInFlight) {
      inFlightExpireRecovery?.let { ctx ->
        if (ctx.trackKey == currentMetadata.trackKey() && ctx.expiredUrl == currentSource) {
          ctx.positionMs = max(0L, getPositionMs())
          pausedExpireRecovery = ctx
        }
      }
    } else if (!fromPause) {
      pausedExpireRecovery = null
    }
    inFlightExpireRecovery = null
    recoveryGeneration++
    recoveryInFlight = false
  }

  /** 恢复播放入口：先确保 FGS 就位，再优先接续被暂停打断的过期刷新，避免在 STATE_IDLE 上裸调 play() 空转。 */
  private fun resumePlaybackInternal() {
    val p = player ?: return
    when (prepareForegroundForPlaybackStart()) {
      PlaybackStartAction.DEFER_UNTIL_SERVICE_ATTACH -> {
        pendingResolveTarget?.preloadOnly = false
        deferPlaybackStartUntilServiceAttach("resume")
        return
      }
      PlaybackStartAction.ABORT_BLOCKED -> {
        clearDeferredPlaybackStart()
        return
      }
      PlaybackStartAction.PLAY_NOW -> clearDeferredPlaybackStart()
    }
    // 异步解析期间用户点播放：实时取消 preloadOnly 并等待该解析回调落盘起播，避免重复推进跳过正在解析的曲目
    val activePending = pendingResolveTarget
    if (activePending != null) {
      activePending.preloadOnly = false
      return
    }
    if (resumeInterruptedExpireRecoveryIfNeeded(requestPlayWhenReady = true)) return
    if (recoveryInFlight) {
      // 恢复刷新已在途（如连续收到两次 play）：仅维持播放意图，避免重新装载已失效的 currentSource
      p.play()
      return
    }
    if (
      shouldTriggerFmRefillOnResume(
        personalFmMode = personalFmMode,
        remoteMode = remoteMode,
        togetherRoomMode = togetherRoomMode,
        playbackState = p.playbackState,
        fmRefillInFlight = fmRefillState.inFlight,
        hasPendingResolve = pendingResolveTarget != null,
      )
    ) {
      val next = playbackQueue.advanceRaw(false)
      if (next != null) {
        resolveAndPlayAsync(next, "resume", true, 5)
      } else {
        // 用户显式点击播放：允许解锁上次空/失败续池留下的自动护栏重试一次
        if (!fmRefillState.inFlight) fmRefillState.reset()
        requestFmRefill("resume")
      }
      return
    }
    if (shouldRebuildIdlePlayerOnResume(p.playbackState, currentSource, recoveryInFlight)) {
      // 其它原因取消恢复后停留在 STATE_IDLE：ExoPlayer 必须重新 prepare 才能起播
      try {
        p.setMediaItem(buildMediaItem(currentSource, currentMetadata, ensureActivePlaybackGeneration()), max(0L, p.currentPosition))
        p.prepare()
      } catch (e: Exception) {
        Log.w(TAG, "rebuild idle player on resume failed", e)
      }
    }
    p.play()
  }

  private fun resumeInterruptedExpireRecoveryIfNeeded(requestPlayWhenReady: Boolean): Boolean {
    val p = player ?: return false
    val interrupted = pausedExpireRecovery ?: return false
    if (interrupted.trackKey != currentMetadata.trackKey() ||
      interrupted.expiredUrl != currentSource ||
      remoteMode ||
      togetherRoomMode
    ) {
      return false
    }
    // 先清上下文再驱动播放，防止 p.play() 触发 onPlayWhenReadyChanged 重入
    pausedExpireRecovery = null
    if (requestPlayWhenReady) {
      // STATE_IDLE 下 play() 不会出声，仅先把 playWhenReady 置 true 以满足恢复回调的播放意图判定
      p.play()
    }
    val heldUrl = interrupted.freshUrl
    if (!heldUrl.isNullOrEmpty()) {
      Log.i(TAG, "resume interrupted expire recovery with held url track=${interrupted.trackKey}")
      if (!applyRecoveredUrl(heldUrl, interrupted.positionMs)) {
        handlePlaybackFailure(interrupted.errorCode, interrupted.errorMessage)
      }
    } else {
      Log.i(TAG, "restart interrupted expire recovery track=${interrupted.trackKey}")
      startUrlExpireRefresh(
        interrupted.trackKey,
        interrupted.track,
        interrupted.expiredUrl,
        interrupted.expireCode,
        interrupted.positionMs,
        interrupted.errorCode,
        interrupted.errorMessage,
      )
    }
    return true
  }

  private fun canContinueRecovery(
    generation: Long,
    tokenSnapshot: Long,
  ): Boolean =
    generation == recoveryGeneration &&
      tokenSnapshot == resolveTokenCounter.get() &&
      !remoteMode &&
      player?.playWhenReady == true

  private fun canContinueAdvance(generation: Long): Boolean =
    generation == recoveryGeneration && !remoteMode && !togetherRoomMode && player?.playWhenReady == true

  private fun isFailedTrack(track: PlaybackQueue.Track): Boolean {
    val currentKey = currentMetadata.trackKey()
    if (currentKey.isNotEmpty()) return track.trackKey() == currentKey
    return track.songId == currentMetadata.songId && (track.songId > 0 || track.url == currentSource)
  }

  private fun currentTrackForFallback(): PlaybackQueue.Track? {
    val currentKey = currentMetadata.trackKey()
    playbackQueue
      .current()
      ?.takeIf {
        if (currentKey.isNotEmpty()) it.trackKey() == currentKey else it.songId == currentMetadata.songId
      }?.let { return it.copy() }
    val meta = currentMetadata
    if (meta.songId <= 0 && meta.sourceId.isEmpty()) return null
    return PlaybackQueue.Track().apply {
      songId = meta.songId
      source = meta.source.ifEmpty { "netease" }
      sourceId = meta.sourceId.ifEmpty { if (meta.songId > 0) meta.songId.toString() else "" }
      extId = meta.extId
      mediaId = meta.mediaId
      albumId = meta.albumId
      title = meta.title
      artist = meta.artist
      album = meta.album
      coverUrl = meta.coverUrl
      durationMs = meta.durationMs
      canLike = meta.canLike
      liked = meta.liked
    }
  }

  /**
   * 播放中途三层自救耗尽后的原生兜底闭环：
   * 先用缓存/插件（或普通错误时的完整解析链）最多重载当前曲一次，仍失败则切下一首。
   * 未起播、已暂停、远控或一起听模式下直接上抛终局错误，不做自治恢复。
   */
  private fun handlePlaybackFailure(
    errorCode: Int,
    message: String?,
  ) {
    if (!trackStartedPlaying || remoteMode || togetherRoomMode || player?.playWhenReady != true) {
      clearDeferredPlaybackStart()
      recoveryInFlight = false
      if (!remoteMode) {
        try {
          player?.pause()
        } catch (_: Exception) {
        }
      }
      emitPlaybackState(true)
      emitError(errorCode, message)
      updateNotification()
      return
    }
    val generation = ++recoveryGeneration
    val track = currentTrackForFallback()
    if (!fallbackReloadDone && track != null && track.source != "local") {
      fallbackReloadDone = true
      recoveryInFlight = true
      val tokenSnapshot = resolveTokenCounter.get()
      val positionMs = max(0L, getPositionMs())
      val trackKey = track.trackKey()
      track.url = null
      emitPlaybackState(true)
      urlResolver.submitResolve(track, expiredUrl = failedOfficialUrl) { url ->
        playbackHandler.post {
          if (!canContinueRecovery(generation, tokenSnapshot) || togetherRoomMode || trackKey != currentMetadata.trackKey()) {
            return@post
          }
          recoveryInFlight = false
          if (url.isNullOrEmpty() || !applyRecoveredUrl(url, positionMs)) {
            advanceAfterFailure(generation)
          }
        }
      }
      return
    }
    advanceAfterFailure(generation)
  }

  private fun advanceAfterFailure(generation: Long) {
    if (playbackQueue.size() == 0 && !personalFmMode) {
      stopAndEmitResolveFailure()
      return
    }
    recoveryInFlight = true
    emitPlaybackState(true)
    resolveAndPlayAsync(playbackQueue.advanceRaw(false), "next", true, 5, generation)
  }

  /**
   * URL 过期自愈：当 cause 链含 InvalidResponseCodeException 且 code 为 403/401/410 时，
   * 经 urlResolver 刷新对应平台直链（成功恢复出声并间隔满 60s 后才允许再次刷新，防 403 死循环）。
   */
  @Synchronized
  private fun tryHandleUrlExpireRetry(error: PlaybackException): Boolean {
    val expireCode = extractUrlExpireResponseCode(error) ?: return false
    val track = currentTrackForFallback() ?: return false
    val trackKey = track.trackKey()
    if (trackKey.isEmpty() || currentSource.isEmpty()) return false
    if (track.source != "netease" && track.source != "qqmusic" && track.source != "kugou") return false
    val allowRetry =
      shouldAllowUrlExpireRetry(
        urlExpireRetried = urlExpireRetried,
        sameTrack = urlExpireRetriedTrackKey == trackKey,
        recoveredAtMs = urlExpireRecoveredAtMs,
        nowElapsedMs = SystemClock.elapsedRealtime(),
      )
    if (!allowRetry) {
      // 刷新得到的新链接再次被拒绝时不再落入普通网络重试，直接走失败兜底
      failedOfficialUrl = currentSource
      handlePlaybackFailure(error.errorCode, error.message)
      return true
    }
    urlExpireRetriedTrackKey = trackKey
    urlExpireRetried = true
    urlExpireRecoveredAtMs = 0L
    startUrlExpireRefresh(
      trackKey,
      track,
      currentSource,
      expireCode,
      max(0L, getPositionMs()),
      error.errorCode,
      error.message,
    )
    return true
  }

  private fun startUrlExpireRefresh(
    trackKey: String,
    track: PlaybackQueue.Track,
    expiredUrl: String,
    expireCode: Int,
    positionMs: Long,
    errorCode: Int,
    errorMessage: String?,
  ) {
    urlExpireRecoveredAtMs = 0L
    recoveryInFlight = true
    val generation = ++recoveryGeneration
    val tokenSnapshot = resolveTokenCounter.get()
    val ctx = InterruptedExpireRecovery(trackKey, track, expiredUrl, positionMs, expireCode, errorCode, errorMessage)
    inFlightExpireRecovery = ctx
    val expiredHost = sanitizeHostForLog(expiredUrl)
    eventLog.record("urlExpireRetry code=$expireCode track=$trackKey gen=$generation")
    emitDiagnosticLog("DIAG-UrlExpireRetry", "track=$trackKey host=$expiredHost code=$expireCode gen=$generation retry=1")
    Log.w(TAG, "url expired $expireCode track=$trackKey host=$expiredHost gen=$generation, fetch fresh url")
    emitPlaybackState(true)
    networkExecutor.execute {
      val freshUrl =
        try {
          urlResolver.refreshExpiredUrl(track, expiredUrl)
        } catch (e: Exception) {
          Log.w(TAG, "url expire retry failed track=$trackKey", e)
          null
        }
      playbackHandler.post {
        if (!canContinueRecovery(generation, tokenSnapshot) || currentMetadata.trackKey() != trackKey) {
          // 被暂停打断后迟到的结果：仍匹配当前失效链接则暂存供用户恢复播放时复用，绝不自动起播
          if (!freshUrl.isNullOrEmpty() && pausedExpireRecovery === ctx && currentSource == expiredUrl) {
            ctx.freshUrl = freshUrl
            Log.i(TAG, "url expire retry cached fresh url after pause track=$trackKey")
          }
          return@post
        }
        if (inFlightExpireRecovery === ctx) inFlightExpireRecovery = null
        recoveryInFlight = false
        if (freshUrl.isNullOrEmpty()) {
          Log.w(TAG, "url expire retry no fresh url track=$trackKey gen=$generation")
          failedOfficialUrl = expiredUrl
          handlePlaybackFailure(errorCode, errorMessage ?: "url expired $expireCode, no fresh url")
          return@post
        }
        val freshHost = sanitizeHostForLog(freshUrl)
        emitDiagnosticLog("DIAG-UrlExpireRetry", "track=$trackKey freshHost=$freshHost gen=$generation apply")
        Log.i(TAG, "url expire retry apply fresh host=$freshHost track=$trackKey gen=$generation")
        if (!applyRecoveredUrl(freshUrl, positionMs)) {
          handlePlaybackFailure(errorCode, errorMessage)
          return@post
        }
        nativeRecoveryTrackKey = ""
        nativeRecoveryAttempts = 0
      }
    }
  }

  private fun recoverCurrentTrackAfterError(error: PlaybackException): Boolean {
    val track = currentTrackForFallback() ?: return false
    val trackKey = track.trackKey()
    if (trackKey.isEmpty() || currentSource.isEmpty() || !isRecoverablePlaybackError(error)) return false
    if (track.source != "netease" && track.source != "qqmusic" && track.source != "kugou") return false
    if (nativeRecoveryTrackKey != trackKey) {
      nativeRecoveryTrackKey = trackKey
      nativeRecoveryAttempts = 0
    }
    if (nativeRecoveryAttempts >= NATIVE_ERROR_RECOVERY_MAX_ATTEMPTS) return false
    nativeRecoveryAttempts++
    recoveryInFlight = true
    val generation = ++recoveryGeneration
    val tokenSnapshot = resolveTokenCounter.get()
    val positionMs = max(0L, getPositionMs())
    Log.w(TAG, "native recover playback error code=${error.errorCode} track=$trackKey")
    emitPlaybackState(true)
    urlResolver.clear(track)
    track.url = null
    urlResolver.submitResolve(track) { url ->
      playbackHandler.post {
        if (!canContinueRecovery(generation, tokenSnapshot) || currentMetadata.trackKey() != trackKey) return@post
        recoveryInFlight = false
        if (url.isNullOrEmpty() || !applyRecoveredUrl(url, positionMs)) {
          handlePlaybackFailure(error.errorCode, error.message)
        }
      }
    }
    return true
  }

  /** 按最新播放意图与元数据从断点重建媒体项，不再无条件调用 play()。 */
  private fun applyRecoveredUrl(
    url: String,
    positionMs: Long,
  ): Boolean {
    val p = player ?: return false
    val metadata = currentMetadata.copy().apply { this.url = url }
    val wantedPlay = p.playWhenReady
    val startAction = if (wantedPlay) prepareForegroundForPlaybackStart() else null
    if (wantedPlay && startAction != PlaybackStartAction.PLAY_NOW) {
      p.pause()
    }
    try {
      clearPendingSeek()
      durationCalibratedForSource = ""
      p.setMediaItem(buildMediaItem(url, metadata, ensureActivePlaybackGeneration()), positionMs)
      p.prepare()
      if (positionMs > 0) beginPendingSeek(positionMs)
    } catch (e: Exception) {
      Log.w(TAG, "rebuild media item failed", e)
      return false
    }
    currentSource = url
    currentMetadata = metadata
    if (startAction == PlaybackStartAction.DEFER_UNTIL_SERVICE_ATTACH) {
      deferPlaybackStartUntilServiceAttach("urlRecovered")
    }
    eventLog.record("urlRecovered track=${metadata.trackKey()} pos=$positionMs")
    clearDecodedAudioFormat()
    val levelSnapshot = urlResolver.currentSongLevelRaw()
    val trackKey = metadata.trackKey()
    val currentTrack = playbackQueue.current()
    if (currentTrack != null && trackKey.isNotEmpty() && currentTrack.trackKey() == trackKey) {
      currentTrack.url = url
      currentTrack.resolvedSongLevelRaw = levelSnapshot
      playbackQueue.updateTrackUrl(currentTrack, url, levelSnapshot)
    } else if (trackKey.isNotEmpty()) {
      playbackQueue.updateTrackUrlByKey(trackKey, url, levelSnapshot)
    }
    failedOfficialUrl = null
    updateNotification()
    emitPlaybackState(true)
    emitProgressChanged()
    prefetchUpcomingUrls()
    return true
  }

  private fun isRecoverablePlaybackError(error: PlaybackException): Boolean {
    val code = error.errorCode
    val isDnsError = error.cause is java.net.UnknownHostException
    return isDnsError ||
      code == PlaybackException.ERROR_CODE_IO_UNSPECIFIED ||
      code == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED ||
      code == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ||
      code == PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE ||
      code == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS ||
      code == PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND ||
      code == PlaybackException.ERROR_CODE_IO_NO_PERMISSION ||
      code == PlaybackException.ERROR_CODE_IO_CLEARTEXT_NOT_PERMITTED ||
      code == PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE
  }

  /**
   * 识别 ExoPlayer 的僵死断言（BUFFERING 且加载已停）。
   * 该断言被包装成未预期运行时异常，错误码不在 [isRecoverablePlaybackError] 白名单里，
   * 只按错误码判断会直接静默上抛，播放器再也不恢复。
   */
  private fun isStuckBufferingError(error: PlaybackException): Boolean {
    var cause: Throwable? = error
    while (cause != null) {
      if (cause is IllegalStateException && cause.message?.contains("stuck buffering") == true) {
        return true
      }
      cause = cause.cause
    }
    return false
  }

  /**
   * 僵死自救：就地按当前 URL 重建播放链并回到原位置。
   * 不依赖 songId 重新解析（本地 / FM 曲目同样适用），每首歌只重建一次防止僵死循环。
   */
  private fun rebuildAfterStuckBuffering(error: PlaybackException): Boolean {
    if (!isStuckBufferingError(error)) return false
    if (stuckRebuildDone) return false
    val p = player ?: return false
    if (currentSource.isEmpty()) return false
    stuckRebuildDone = true
    val positionMs = max(0L, getPositionMs())
    // 重建前清掉全部次要加载通道：僵死大概率由它们与播放侧抢占导致
    cancelPromotion()
    AudioCacheProvider.cancelFullDownload()
    cancelSongCacheDownload()
    releaseNextTrackPreload()
    val startAction = prepareForegroundForPlaybackStart()
    if (startAction == PlaybackStartAction.ABORT_BLOCKED) {
      p.pause()
      updateNotification()
      emitPlaybackState(true)
      return false
    }
    try {
      if (startAction == PlaybackStartAction.DEFER_UNTIL_SERVICE_ATTACH) {
        p.pause()
      }
      p.setMediaItem(buildMediaItem(currentSource, currentMetadata, ensureActivePlaybackGeneration()))
      p.prepare()
      if (positionMs > 0) {
        p.seekTo(positionMs)
        beginPendingSeek(positionMs)
      }
      if (startAction == PlaybackStartAction.PLAY_NOW) {
        p.play()
      } else {
        deferPlaybackStartUntilServiceAttach("stuckRebuild")
      }
    } catch (e: Exception) {
      Log.e(TAG, "stuck buffering rebuild failed", e)
      return false
    }
    updateNotification()
    emitPlaybackState(true)
    emitProgressChanged()
    return true
  }

  private fun trackToMetadata(track: PlaybackQueue.Track): TrackMetadata {
    val m = TrackMetadata()
    m.songId = track.songId
    m.sourceId = track.sourceId
    m.extId = track.extId
    m.mediaId = track.mediaId
    m.albumId = track.albumId
    m.durationMs = track.durationMs
    m.canLike = track.canLike
    m.liked = track.liked
    m.title = track.title
    m.artist = track.artist
    m.album = track.album
    m.coverUrl = track.coverUrl
    m.url = track.url ?: ""
    m.source = track.source
    return m
  }

  private fun emitDiagnosticLog(
    tag: String,
    message: String,
  ) {
    plugin?.let {
      val payload = JSObject()
      payload.put("tag", tag)
      payload.put("message", message)
      it.emitEvent("diagnosticLog", payload, false)
    }
  }

  private fun startTrackFromState(
    source: String?,
    metadata: TrackMetadata?,
    likedState: Boolean,
    autoPlay: Boolean = true,
    startPositionMs: Long = 0L,
  ) {
    if (player == null) return
    clearDeferredPlaybackStart()
    val safeStartPositionMs = max(0L, startPositionMs)
    currentSource = source ?: ""
    currentMetadata = metadata?.copy() ?: TrackMetadata()
    clearDecodedAudioFormat()
    liked = likedState
    clearPendingSeek()
    updateLastKnownPosition(safeStartPositionMs)
    durationCalibratedForSource = ""
    val startAction = if (autoPlay) prepareForegroundForPlaybackStart() else null
    player?.let {
      // 换源会继承旧的 playWhenReady，预载或等待/被拒 FGS 时必须在 setMediaSource / prepare 前暂停。
      if (!autoPlay || startAction != PlaybackStartAction.PLAY_NOW) it.pause()
      // 下一曲已在 DefaultPreloadManager 预加载：仅从头起播且代际严格递增时按 URL 复用 PreloadMediaSource。
      // 不按 MediaItem.equals 匹配——封面字节在预载与起播之间可能已被 loadCoverBitmapAsync 更新
      val preloadedItem = preloadedNextItem
      val matchesFreshPreload =
        preloadedItem != null &&
          source == preloadedNextUrl &&
          preloadedNextGeneration > currentPlaybackGeneration
      val preloaded =
        if (safeStartPositionMs <= 0L && matchesFreshPreload) {
          preloadedItem?.let { item -> preloadManager?.getMediaSource(item) }
        } else {
          null
        }
      if (preloaded != null && preloadedItem != null) {
        currentPlaybackGeneration = preloadedNextGeneration
        it.setMediaSource(preloaded)
        // 起播后移出预载管理器避免条目累积；isUsedByPlayer 守卫保证只清理预载侧资源
        preloadManager?.remove(preloadedItem)
        preloadedNextItem = null
        preloadedNextUrl = null
        preloadedNextGeneration = 0L
      } else {
        currentPlaybackGeneration = playbackGenerationCounter.incrementAndGet()
        val item = buildMediaItem(source, metadata ?: TrackMetadata(), currentPlaybackGeneration)
        // 断点续播 / 切音质重载直接以 startPositionMs 装载，避免先闪 0:00 及从 0 字节无效拉流
        if (safeStartPositionMs > 0L) {
          it.setMediaItem(item, safeStartPositionMs)
        } else {
          it.setMediaItem(item)
        }
      }
      it.prepare()
      if (safeStartPositionMs > 0L) {
        beginPendingSeek(safeStartPositionMs)
      }
      // 预载场景（冷启动恢复且未开自动播放）只装载不发声；后台等待 FGS 挂接时暂存起播意图
      when (startAction) {
        PlaybackStartAction.PLAY_NOW -> it.play()
        PlaybackStartAction.DEFER_UNTIL_SERVICE_ATTACH -> deferPlaybackStartUntilServiceAttach("startTrack")
        PlaybackStartAction.ABORT_BLOCKED, null -> Unit
      }
    }
    loadCoverBitmapAsync(currentMetadata.coverUrl)
    requestCarLyricTimeline(currentMetadata)
    updateMediaSessionButtons()
    updateNotification()
    emitPlaybackState(true)
    emitProgressChanged()
  }

  private fun clearDecodedAudioFormat() {
    currentDecodedQuality = null
    currentDecodedQualityTrackKey = ""
    currentDecodedQualityGeneration = 0L
  }

  private fun handleDecodedAudioFormat(
    format: Format,
    generation: Long,
  ) {
    if (remoteMode || currentSource.isEmpty()) return
    if (generation <= 0L || generation != currentPlaybackGeneration) return
    val trackKey = currentMetadata.trackKey().ifEmpty { playbackQueue.current()?.trackKey().orEmpty() }
    val fallbackBitRate =
      if (format.averageBitrate <= 0 && format.peakBitrate <= 0 && format.bitrate <= 0) {
        estimateFallbackBitRate(currentSource, resolveEffectiveDurationMs())
      } else {
        0
      }
    val quality = AudioFormatQualityMapper.fromFormat(format, fallbackBitRate) ?: return
    if (
      quality == currentDecodedQuality &&
      trackKey == currentDecodedQualityTrackKey &&
      generation == currentDecodedQualityGeneration
    ) {
      return
    }
    currentDecodedQuality = quality
    currentDecodedQualityTrackKey = trackKey
    currentDecodedQualityGeneration = generation
    emitDecodedAudioFormat(quality, trackKey, generation)
  }

  private fun emitCurrentDecodedAudioFormat() {
    val quality = currentDecodedQuality ?: return
    val generation = currentDecodedQualityGeneration
    if (generation <= 0L || generation != currentPlaybackGeneration) return
    emitDecodedAudioFormat(quality, currentDecodedQualityTrackKey, generation)
  }

  private fun emitDecodedAudioFormat(
    quality: DecodedAudioQuality,
    trackKey: String,
    playbackGeneration: Long,
  ) {
    val payload = JSObject()
    payload.put("codec", quality.codec)
    payload.put("sampleRate", quality.sampleRate)
    payload.put("bitsPerSample", quality.bitsPerSample)
    payload.put("bitRate", quality.bitRate)
    payload.put("channels", quality.channels)
    payload.put("playbackGeneration", playbackGeneration)
    if (trackKey.isNotEmpty()) {
      payload.put("trackKey", trackKey)
    }
    plugin?.emitEvent("audioFormatChanged", payload, true)
  }

  private fun resolveEffectiveDurationMs(): Long {
    val playerDur = player?.duration ?: C.TIME_UNSET
    if (playerDur != C.TIME_UNSET && playerDur > 0L) return playerDur
    if (currentMetadata.durationMs > 0L) return currentMetadata.durationMs
    return playbackQueue.current()?.durationMs ?: 0L
  }

  private fun estimateFallbackBitRate(
    source: String,
    durationMs: Long,
  ): Int {
    if (source.isEmpty() || durationMs <= 0L) return 0
    val contentLength =
      try {
        if (source.startsWith("http://") || source.startsWith("https://")) {
          val cache = AudioCacheProvider.peekSimpleCache()
          val cacheKey = AudioCacheProvider.resolveCacheKey(Uri.parse(source))
          cache?.getContentMetadata(cacheKey)?.let { ContentMetadata.getContentLength(it) } ?: -1L
        } else if (source.startsWith("content://")) {
          resolveContentLength(appContext, Uri.parse(source))
        } else if (source.startsWith("file://")) {
          Uri.parse(source).path?.let { File(it).length() } ?: -1L
        } else if (source.startsWith("/")) {
          File(source).length()
        } else {
          -1L
        }
      } catch (_: Throwable) {
        -1L
      }
    return AudioFormatQualityMapper.estimateBitRate(contentLength, durationMs)
  }

  private fun buildAvailableSessionCommands(): SessionCommands {
    val builder = SessionCommands.Builder().add(nextSessionCommand).add(previousSessionCommand)
    if (currentMetadata.canLike) builder.add(favoriteSessionCommand)
    if (desktopLyricButtonEnabled) builder.add(desktopLyricSessionCommand)
    return builder.build()
  }

  private fun buildAvailablePlayerCommands(): Player.Commands {
    val builder = Player.Commands.Builder().addAll(MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS)
    builder.add(Player.COMMAND_SEEK_TO_NEXT)
    builder.add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
    builder.add(Player.COMMAND_SEEK_TO_PREVIOUS)
    builder.add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
    builder.removeIf(Player.COMMAND_GET_TIMELINE, shouldSuppressCarQueueIndex())
    return builder.build()
  }

  private fun buildCustomLayout(): List<CommandButton> = buildMediaButtonPreferences()

  private fun buildMediaButtonPreferences(): List<CommandButton> {
    val buttons = ArrayList<CommandButton>()
    if (!controllerEnabled) return buttons

    if (currentMetadata.canLike) {
      buttons.add(
        CommandButton
          .Builder(if (liked) CommandButton.ICON_HEART_FILLED else CommandButton.ICON_HEART_UNFILLED)
          .setSessionCommand(favoriteSessionCommand)
          .setDisplayName(appContext.getString(R.string.playback_notification_favorite))
          .setSlots(CommandButton.SLOT_BACK_SECONDARY, CommandButton.SLOT_OVERFLOW)
          .build(),
      )
    }

    buttons.add(
      CommandButton
        .Builder(CommandButton.ICON_PREVIOUS)
        .setSessionCommand(previousSessionCommand)
        .setDisplayName(appContext.getString(R.string.playback_notification_previous))
        .setSlots(CommandButton.SLOT_BACK)
        .build(),
    )

    buttons.add(
      CommandButton
        .Builder(CommandButton.ICON_NEXT)
        .setSessionCommand(nextSessionCommand)
        .setDisplayName(appContext.getString(R.string.playback_notification_next))
        .setSlots(CommandButton.SLOT_FORWARD)
        .build(),
    )

    if (desktopLyricButtonEnabled) {
      buttons.add(
        CommandButton
          .Builder(CommandButton.ICON_SUBTITLES)
          .setSessionCommand(desktopLyricSessionCommand)
          .setDisplayName(appContext.getString(R.string.playback_notification_desktop_lyric))
          .setSlots(CommandButton.SLOT_FORWARD_SECONDARY, CommandButton.SLOT_OVERFLOW)
          .build(),
      )
    }

    return buttons
  }

  private fun updateMediaSessionButtons() {
    val currentSession = session ?: return
    val customLayout = buildCustomLayout()
    val mediaButtonPreferences = buildMediaButtonPreferences()
    val sessionCommands = buildAvailableSessionCommands()

    currentSession.setCustomLayout(customLayout)
    currentSession.setMediaButtonPreferences(mediaButtonPreferences)
    for (controller in currentSession.connectedControllers) {
      currentSession.setAvailableCommands(controller, sessionCommands, buildAvailablePlayerCommands())
    }
  }

  private fun hasActiveBackgroundWork(): Boolean =
    hasActiveBackgroundPlaybackWork(
      recoveryInFlight = recoveryInFlight,
      pendingPreloadOnly = pendingResolveTarget?.preloadOnly,
      fmRefillInFlight = fmRefillState.inFlight,
      deferredPlayPending = deferredPlayback.isPending(),
    )

  private fun updateNotification() {
    if (service == null || player == null) return

    val activeBackgroundWork = hasActiveBackgroundWork()
    if (
      shouldClearEmptyNotification(
        remoteMode = remoteMode,
        hasMediaItem = player?.currentMediaItem != null,
        currentSource = currentSource,
        remoteTitle = currentMetadata.title,
        hasActiveBackgroundWork = activeBackgroundWork,
      )
    ) {
      clearNotification()
      return
    }

    val notification = buildNotification()
    val p = player
    val stayForeground =
      shouldStayForeground(
        remoteMode = remoteMode,
        playbackState = p?.playbackState ?: Player.STATE_IDLE,
        playWhenReady = p?.playWhenReady == true,
        remoteIsPlaying = remoteIsPlaying,
        hasActiveBackgroundWork = activeBackgroundWork,
      )
    try {
      if (stayForeground) {
        cancelPendingForegroundDetach()
        service?.startForeground(PlaybackConstants.NOTIFICATION_ID, notification)
        foregroundActive = true
      } else {
        notifyIfPermitted(notification)
        scheduleForegroundDetachIfNeeded()
      }
    } catch (error: SecurityException) {
      Log.w(TAG, "Failed to show playback notification", error)
    } catch (error: IllegalStateException) {
      if (!isForegroundServiceStartNotAllowed(error)) throw error
      Log.w(TAG, "Failed to enter foreground service from background", error)
      foregroundActive = false
      eventLog.record("fgs startForeground blocked")
      notifyIfPermitted(notification)
    }
  }

  private fun notifyIfPermitted(notification: Notification) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      appContext.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
      android.content.pm.PackageManager.PERMISSION_GRANTED
    ) {
      return
    }
    NotificationManagerCompat.from(appContext).notify(PlaybackConstants.NOTIFICATION_ID, notification)
  }

  private fun cancelPendingForegroundDetach() {
    pendingForegroundDetachRunnable?.let { runnable ->
      playbackHandler.removeCallbacks(runnable)
      pendingForegroundDetachRunnable = null
    }
  }

  private fun scheduleForegroundDetachIfNeeded() {
    if (!foregroundActive || pendingForegroundDetachRunnable != null) return
    val runnable =
      Runnable {
        pendingForegroundDetachRunnable = null
        val activeService = service ?: return@Runnable
        val p = player ?: return@Runnable
        val stayForeground =
          shouldStayForeground(
            remoteMode = remoteMode,
            playbackState = p.playbackState,
            playWhenReady = p.playWhenReady,
            remoteIsPlaying = remoteIsPlaying,
            hasActiveBackgroundWork = hasActiveBackgroundWork(),
          )
        if (stayForeground) return@Runnable
        try {
          ServiceCompat.stopForeground(activeService, ServiceCompat.STOP_FOREGROUND_DETACH)
          foregroundActive = false
          eventLog.record("fgs detached after pause grace")
        } catch (error: Exception) {
          Log.w(TAG, "Failed to detach foreground playback service after pause grace", error)
        }
      }
    pendingForegroundDetachRunnable = runnable
    playbackHandler.postDelayed(runnable, FGS_DETACH_DELAY_MS)
  }

  private fun isForegroundServiceStartNotAllowed(error: IllegalStateException): Boolean {
    val className = error.javaClass.name
    val message = error.message
    return className.contains("ForegroundServiceStartNotAllowedException") ||
      (message != null && message.contains("ForegroundService"))
  }

  private fun buildNotification(): Notification {
    val builder =
      NotificationCompat
        .Builder(appContext, PlaybackConstants.CHANNEL_ID)
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentIntent(buildContentIntent())
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setShowWhen(false)
        .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setOngoing(isEffectivelyPlaying() || isEffectivelyBuffering())
        .setContentTitle(safeText(effectiveMediaTitle(currentMetadata), appContext.getString(R.string.app_name)))
        .setContentText(safeText(currentMetadata.artist, ""))
        .setLargeIcon(coverBitmap)

    if (!controllerEnabled) return builder.build()

    var actionCount = 0

    if (currentMetadata.canLike) {
      builder.addAction(
        buildNotificationAction(
          if (liked) ICON_GLYPH_FAVORITE_FILLED else ICON_GLYPH_FAVORITE_OUTLINE,
          if (liked) android.R.drawable.btn_star_big_on else android.R.drawable.btn_star_big_off,
          appContext.getString(R.string.playback_notification_favorite),
          PlaybackConstants.ACTION_FAVORITE,
        ),
      )
      actionCount++
    }

    val previousActionIndex = actionCount
    builder.addAction(
      buildNotificationAction(
        ICON_GLYPH_PREVIOUS,
        android.R.drawable.ic_media_previous,
        appContext.getString(R.string.playback_notification_previous),
        PlaybackConstants.ACTION_PREVIOUS,
      ),
    )
    actionCount++

    val playPauseActionIndex = actionCount
    val notificationActive = isNotificationPlaybackActiveNow()
    builder.addAction(
      buildNotificationAction(
        if (notificationActive) ICON_GLYPH_PAUSE else ICON_GLYPH_PLAY,
        if (notificationActive) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
        appContext.getString(R.string.playback_notification_play_pause),
        PlaybackConstants.ACTION_TOGGLE_PLAYBACK,
      ),
    )
    actionCount++

    val nextActionIndex = actionCount
    builder.addAction(
      buildNotificationAction(
        ICON_GLYPH_NEXT,
        android.R.drawable.ic_media_next,
        appContext.getString(R.string.playback_notification_next),
        PlaybackConstants.ACTION_NEXT,
      ),
    )

    if (desktopLyricButtonEnabled) {
      builder.addAction(
        buildNotificationAction(
          ICON_GLYPH_LYRIC,
          if (desktopLyricEnabled) android.R.drawable.presence_audio_online else android.R.drawable.presence_audio_busy,
          appContext.getString(R.string.playback_notification_desktop_lyric),
          PlaybackConstants.ACTION_DESKTOP_LYRIC,
        ),
      )
    }

    val compactActionIndices = intArrayOf(previousActionIndex, playPauseActionIndex, nextActionIndex)

    if (session != null) {
      builder.setStyle(
        androidx.media3.session.MediaStyleNotificationHelper
          .MediaStyle(session!!)
          .setShowActionsInCompactView(*compactActionIndices),
      )
    } else {
      builder.setStyle(
        MediaNotificationCompat
          .MediaStyle()
          .setShowActionsInCompactView(*compactActionIndices),
      )
    }

    return builder.build()
  }

  private fun buildNotificationAction(
    glyph: String?,
    fallbackIconResId: Int,
    title: CharSequence,
    action: String,
  ): NotificationCompat.Action {
    val pendingIntent = buildActionPendingIntent(action)
    val iconBitmap = glyph?.let { renderNotificationGlyph(it) }
    if (iconBitmap != null) {
      return NotificationCompat.Action.Builder(IconCompat.createWithBitmap(iconBitmap), title, pendingIntent).build()
    }
    return NotificationCompat.Action.Builder(fallbackIconResId, title, pendingIntent).build()
  }

  private fun renderNotificationGlyph(glyph: String): Bitmap? {
    val typeface = getNotificationIconTypeface() ?: return null
    val density = appContext.resources.displayMetrics.density
    val bitmapSize = max(48, Math.round(24f * density))
    val textSize = bitmapSize * 0.78f

    val bitmap = Bitmap.createBitmap(bitmapSize, bitmapSize, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG)
    paint.color = Color.WHITE
    paint.typeface = typeface
    paint.textAlign = Paint.Align.CENTER
    paint.textSize = textSize

    val fontMetrics = paint.fontMetrics
    val baseline = (bitmapSize - fontMetrics.ascent - fontMetrics.descent) / 2f
    canvas.drawText(glyph, bitmapSize / 2f, baseline, paint)
    return bitmap
  }

  @Synchronized
  private fun getNotificationIconTypeface(): Typeface? {
    if (notificationIconTypeface != null) return notificationIconTypeface
    return try {
      notificationIconTypeface = Typeface.createFromAsset(appContext.assets, NOTIFICATION_ICON_FONT_ASSET)
      notificationIconTypeface
    } catch (error: Exception) {
      Log.w(TAG, "Failed to load notification icon font", error)
      null
    }
  }

  private fun buildContentIntent(): PendingIntent {
    val intent = Intent(appContext, MainActivity::class.java)
    intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    return PendingIntent.getActivity(
      appContext,
      0,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or immutableFlag(),
    )
  }

  private fun buildActionPendingIntent(action: String): PendingIntent {
    val intent = Intent(appContext, PlaybackActionReceiver::class.java)
    intent.action = action
    return PendingIntent.getBroadcast(
      appContext,
      action.hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or immutableFlag(),
    )
  }

  private fun immutableFlag(): Int = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0

  private fun extractKeyEvent(intent: Intent?): KeyEvent? {
    if (intent == null) return null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      return intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
    }
    @Suppress("DEPRECATION")
    return intent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT)
  }

  @Synchronized
  private fun clearNotification() {
    stopProgressUpdates()
    cancelPendingForegroundDetach()
    foregroundActive = false
    try {
      service?.let { ServiceCompat.stopForeground(it, ServiceCompat.STOP_FOREGROUND_REMOVE) }
    } catch (error: Exception) {
      Log.w(TAG, "Failed to stop foreground playback service", error)
    }
    NotificationManagerCompat.from(appContext).cancel(PlaybackConstants.NOTIFICATION_ID)
  }

  private fun startProgressUpdates() {
    playbackHandler.removeCallbacks(progressRunnable)
    playbackHandler.post(progressRunnable)
  }

  private fun stopProgressUpdates() {
    playbackHandler.removeCallbacks(progressRunnable)
  }

  private fun emitPlaybackState(retain: Boolean) {
    val state = buildState()
    cachedIsPlaying = player?.isPlaying == true
    cachedIsBuffering = player?.playbackState == Player.STATE_BUFFERING
    cachedPlaybackRate = player?.playbackParameters?.speed ?: 1f
    cachedDurationMs = getDurationMs()
    mainLyricClockListener?.invoke()
    pushDynamicIslandProgress(getLyricPositionMs(), isEffectivelyPlaying())
    plugin?.emitEvent("playbackStateChanged", state, retain)
    // 外部 API WS 广播：stateChanged 不在高频过滤名单内，会推送给所有 WS 客户端
    ExternalApiBroadcaster.broadcast("stateChanged", state)
  }

  private fun emitProgressChanged() {
    // preloadOnly / 暂停态起播也会立即上报一次进度，必须以真实播放态为准，防止暂停时歌词时钟误插值
    cachedIsPlaying = player?.isPlaying == true
    emitProgressChanged(getPositionMs(), true, false)
  }

  private fun emitProgressChanged(
    positionMs: Long,
    acknowledgePendingSeek: Boolean,
    authoritative: Boolean,
  ) {
    val safePositionMs = max(0L, positionMs)
    if (acknowledgePendingSeek) {
      rememberReportedPosition(safePositionMs)
    } else {
      updateLastKnownPosition(safePositionMs)
    }
    if (authoritative) mainLyricClockListener?.invoke()
    pushDynamicIslandProgress(safePositionMs, isEffectivelyPlaying())
    // 隐藏窗口不推高频进度（250ms 周期对齐桌面 broadcast 第三参语义）；记账与灵动岛通道不受影响
    if (webViewVisible) {
      plugin?.let {
        val payload = JSObject()
        payload.put("durationMs", getDurationMs())
        payload.put("positionMs", safePositionMs)
        if (authoritative) payload.put("authoritative", true)
        it.emitEvent("progressChanged", payload, true)
      }
    }
  }

  private fun emitEnded() {
    plugin?.let {
      val payload = JSObject()
      payload.put("durationMs", getDurationMs())
      it.emitEvent("ended", payload, true)
    }
    // 外部 API WS 广播：ended 事件无附加数据
    ExternalApiBroadcaster.broadcast("ended", null)
  }

  private fun emitError(
    errorCode: Int,
    message: String?,
  ) {
    val safeLog = formatEmitErrorLog(errorCode, currentMetadata.songId, currentSource)
    eventLog.record(safeLog)
    // 终局错误必须留痕，但 logcat 与原生事件仅记录错误码、曲目 ID 与脱敏 host，避免原始异常文本泄露签名 URL 或敏感参数
    Log.w(TAG, safeLog)
    plugin?.let {
      val payload = JSObject()
      payload.put("errorCode", errorCode)
      if (message != null) payload.put("message", message)
      it.emitEvent("error", payload, true)
    }
  }

  private fun emitCustomAction(
    action: String,
    songId: Long?,
    likedState: Boolean?,
    desktopLyricEnabledState: Boolean?,
    collapsedState: Boolean?,
    success: Boolean,
    message: String?,
  ) {
    plugin?.let {
      val payload = JSObject()
      payload.put("action", action)
      payload.put("success", success)
      if (songId != null) payload.put("songId", songId)
      if (likedState != null) payload.put("liked", likedState)
      if (desktopLyricEnabledState != null) payload.put("desktopLyricEnabled", desktopLyricEnabledState)
      if (collapsedState != null) payload.put("collapsed", collapsedState)
      if (message != null) payload.put("message", message)
      it.emitEvent("customAction", payload, true)
    }
  }

  /** 房间模式下的系统进度跳转：位置交给 JS，由房间指令同步给其他成员。 */
  private fun emitRoomSeek(positionMs: Long) {
    plugin?.let {
      val payload = JSObject()
      payload.put("action", "seek")
      payload.put("success", true)
      payload.put("positionMs", max(0L, positionMs))
      it.emitEvent("customAction", payload, true)
    }
  }

  // ========== 频谱可视化 ==========

  @Synchronized
  fun enableVisualizer(enable: Boolean): Boolean {
    visualizerRequested = enable
    updateFftListenerAttachment()
    return true
  }

  /**
   * 切换 FFT 算法方案。字段 @Volatile，任意线程调用；音频线程下次 analyze 生效。
   * @param mode "pc" 对齐桌面端；"android" 保留原生方案
   */
  fun setSpectrumAlgorithm(mode: String): Boolean {
    fftAudioProcessor.setAlgorithm(mode)
    return true
  }

  /** 启用/禁用均衡器。字段 @Volatile，任意线程调用；音频线程下次 queueInput 生效。 */
  fun setEqualizerEnabled(enabled: Boolean) {
    eqAudioProcessor.setEnabled(enabled)
  }

  /** 更新 10 频段增益（dB）。任意线程调用，原子替换系数快照。 */
  fun setEqualizerBands(gainsDb: FloatArray) {
    eqAudioProcessor.setBands(gainsDb)
  }

  /** 更新前级增益（dB）。任意线程调用，原子替换系数快照。 */
  fun setEqualizerPreamp(preampDb: Float) {
    eqAudioProcessor.setPreamp(preampDb)
  }

  private fun updateFftListenerAttachment() {
    // 隐藏期间不挂载监听，FftAudioProcessor 在无监听时直接早退跳过 FFT 计算
    if (visualizerRequested && webViewVisible) {
      fftAudioProcessor.setListener(this::onFftData)
    } else {
      fftAudioProcessor.setListener(null)
    }
  }

  private fun onFftData(
    fftBins: IntArray,
    lowFreq: Float,
  ) {
    if (!visualizerRequested) return
    // 音频线程约 10ms 一帧；隐藏窗口连 evaluateJavascript 都不能发，
    // 否则会持续唤醒 WebView 渲染导致 buffer 积压（BLASTBufferQueue 刷屏错误）与耗电
    if (!webViewVisible) return
    val len = fftBins.size
    synchronized(visualizerSnapshotLock) {
      var buf = visualizerByteBuf
      if (buf == null || buf.size != len) {
        buf = ByteArray(len)
        visualizerByteBuf = buf
      }
      for (i in 0 until len) {
        buf[i] = fftBins[i].toByte()
      }
      pendingLowFreq = lowFreq
      hasPendingVisualizerData = true
    }
    if (visualizerEmitScheduled.compareAndSet(false, true)) {
      mainHandler.post(visualizerEmitTask)
    }
  }

  private val visualizerSnapshotLock = java.lang.Object()
  private var visualizerByteBuf: ByteArray? = null
  private var pendingLowFreq = 0f
  private var hasPendingVisualizerData = false
  private val visualizerEmitScheduled = AtomicBoolean(false)

  private val visualizerEmitTask =
    Runnable {
      visualizerEmitScheduled.set(false)
      val currentPlugin = plugin ?: return@Runnable

      val snapshot: ByteArray
      val lowFreq: Float
      synchronized(visualizerSnapshotLock) {
        if (!hasPendingVisualizerData || visualizerByteBuf == null) return@Runnable
        snapshot = visualizerByteBuf!!.clone()
        lowFreq = pendingLowFreq
        hasPendingVisualizerData = false
      }

      val b64 = Base64.encodeToString(snapshot, Base64.NO_WRAP)
      val payload = JSObject()
      payload.put("fftB64", b64)
      payload.put("lowFreq", lowFreq.toDouble())
      currentPlugin.emitEvent("visualizerData", payload, false)
    }

  private fun loadCoverBitmapAsync(coverUrl: String?) {
    val artworkToken = artworkTokenCounter.incrementAndGet()
    val normalizedCoverUrl = normalizeMediaUrl(coverUrl)
    if (normalizedCoverUrl.isNullOrEmpty() || normalizedCoverUrl.startsWith("blob:")) {
      coverBitmap = BitmapFactory.decodeResource(appContext.resources, R.mipmap.ic_launcher)
      coverArtworkBytes = encodeArtworkBytes(coverBitmap)
      bufferedCoverBitmap = coverBitmap
      dynamicIslandService?.pushCover(coverBitmap)
      updateNotification()
      return
    }

    artworkExecutor.execute {
      var bitmap: Bitmap? = null
      var inputStream: InputStream? = null
      var connection: HttpURLConnection? = null

      try {
        if (normalizedCoverUrl.startsWith("data:")) {
          val commaIdx = normalizedCoverUrl.indexOf(',')
          val base64MarkerIdx = normalizedCoverUrl.indexOf(";base64")
          if (commaIdx > 0 &&
            base64MarkerIdx > 0 &&
            base64MarkerIdx < commaIdx &&
            normalizedCoverUrl.startsWith("data:image/")
          ) {
            val base64Data = normalizedCoverUrl.substring(commaIdx + 1)
            try {
              val decoded = Base64.decode(base64Data, Base64.DEFAULT)
              bitmap = BitmapFactory.decodeByteArray(decoded, 0, decoded.size)
            } catch (ignored: IllegalArgumentException) {
            }
          }
        } else if (normalizedCoverUrl.startsWith("http://") || normalizedCoverUrl.startsWith("https://")) {
          connection = URL(normalizedCoverUrl).openConnection() as HttpURLConnection
          connection.connectTimeout = 8000
          connection.readTimeout = 8000
          connection.doInput = true
          connection.connect()
          inputStream = connection.inputStream
          bitmap = BitmapFactory.decodeStream(inputStream)
        } else if (normalizedCoverUrl.startsWith("content://")) {
          val resolver = appContext.contentResolver
          inputStream = resolver.openInputStream(Uri.parse(normalizedCoverUrl))
          if (inputStream != null) {
            bitmap = BitmapFactory.decodeStream(inputStream)
          }
        } else if (normalizedCoverUrl.startsWith("file://")) {
          bitmap = BitmapFactory.decodeFile(Uri.parse(normalizedCoverUrl).path)
        }
      } catch (error: Exception) {
        Log.w(TAG, "Failed to load cover art", error)
      } finally {
        try {
          inputStream?.close()
        } catch (ignored: Exception) {
        }
        connection?.disconnect()
      }

      val resolvedBitmap = bitmap ?: BitmapFactory.decodeResource(appContext.resources, R.mipmap.ic_launcher)
      val encodedBytes = encodeArtworkBytes(resolvedBitmap)

      playbackHandler.post {
        if (artworkToken != artworkTokenCounter.get()) {
          emitDiagnosticLog("DIAG-Artwork", "stale cover ignored")
          return@post
        }
        coverBitmap = resolvedBitmap
        coverArtworkBytes = encodedBytes
        bufferedCoverBitmap = resolvedBitmap
        dynamicIslandService?.pushCover(resolvedBitmap)
        refreshCurrentMediaItemMetadata()
        updateNotification()
      }
    }
  }

  private fun toggleFavoriteAsync() {
    if (!currentMetadata.canLike || currentMetadata.songId <= 0) {
      emitCustomAction("favorite", currentMetadata.songId, liked, null, null, false, "favorite_unavailable")
      return
    }

    if (apiBaseUrl.isEmpty() || cookie.isEmpty()) {
      emitCustomAction("favorite", currentMetadata.songId, liked, null, null, false, "login_required")
      return
    }

    val targetLike = !liked
    val songId = currentMetadata.songId
    val trackKey = currentMetadata.trackKey()
    val requestCookie = cookie
    synchronized(this) {
      if (favoriteRequestInFlight) {
        emitCustomAction("favorite", songId, liked, null, null, false, "favorite_busy")
        return
      }
      favoriteRequestInFlight = true
    }

    networkExecutor.execute {
      val requestResult = performFavoriteRequest(songId, targetLike, requestCookie)
      playbackHandler.post {
        favoriteRequestInFlight = false
        val sameAccount = cookie.isNotEmpty() && cookie == requestCookie
        val effectiveSuccess = requestResult.success && sameAccount
        if (effectiveSuccess) {
          playbackQueue.updateTrackLiked(trackKey, targetLike)
          if (currentMetadata.trackKey() == trackKey && currentMetadata.songId == songId) {
            liked = targetLike
            currentMetadata.liked = targetLike
            updateMediaSessionButtons()
            updateNotification()
          }
        }
        emitCustomAction(
          "favorite",
          songId,
          if (effectiveSuccess) targetLike else liked,
          null,
          null,
          effectiveSuccess,
          if (requestResult.success && !sameAccount) "account_changed" else requestResult.message,
        )
      }
    }
  }

  private fun performFavoriteRequest(
    songId: Long,
    targetLike: Boolean,
    requestCookie: String,
  ): FavoriteRequestResult {
    val likeEndpoint = if (apiBaseUrl.endsWith("/like")) apiBaseUrl else "$apiBaseUrl/like"

    for (attempt in 1..FAVORITE_REQUEST_MAX_ATTEMPTS) {
      var connection: HttpURLConnection? = null
      try {
        // cookie 只走请求头：query 再带一份会让请求行+Cookie 头越过 nanohttpd 8192 上限，代理层直接 500
        val separator = if (likeEndpoint.contains("?")) "&" else "?"
        val urlString =
          "$likeEndpoint${separator}id=$songId&like=$targetLike" +
            "&timestamp=${System.currentTimeMillis()}"

        connection = URL(urlString).openConnection() as HttpURLConnection
        connection.requestMethod = "GET"
        connection.connectTimeout = 10000
        connection.readTimeout = 10000
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("Cookie", requestCookie)
        connection.connect()

        val httpCode = connection.responseCode
        val inputStream = if (httpCode >= 400) connection.errorStream else connection.inputStream
        val response = readStream(inputStream)
        val businessCode = parseBusinessCode(response)

        if (httpCode == 200 && businessCode == 200) {
          return FavoriteRequestResult.success()
        }

        if (businessCode == 301 || businessCode == 401 || response.contains("需要登录")) {
          return FavoriteRequestResult.failure("login_required")
        }

        if (attempt >= FAVORITE_REQUEST_MAX_ATTEMPTS || !shouldRetryFavoriteRequest(httpCode, businessCode)) {
          Log.w(TAG, "Favorite request failed, httpCode=$httpCode, businessCode=$businessCode, response=$response")
          return FavoriteRequestResult.failure("favorite_failed")
        }
      } catch (error: Exception) {
        Log.w(TAG, "Failed to toggle song favorite, attempt=$attempt", error)
        if (attempt >= FAVORITE_REQUEST_MAX_ATTEMPTS) {
          return FavoriteRequestResult.failure("favorite_failed")
        }
      } finally {
        connection?.disconnect()
      }

      try {
        Thread.sleep(FAVORITE_REQUEST_RETRY_DELAY_MS)
      } catch (error: InterruptedException) {
        Thread.currentThread().interrupt()
        return FavoriteRequestResult.failure("favorite_failed")
      }
    }

    return FavoriteRequestResult.failure("favorite_failed")
  }

  private fun parseBusinessCode(response: String?): Int {
    if (response.isNullOrEmpty()) return -1
    return try {
      JSONObject(response).optInt("code", -1)
    } catch (error: Exception) {
      Log.w(TAG, "Failed to parse favorite response", error)
      -1
    }
  }

  private fun shouldRetryFavoriteRequest(
    httpCode: Int,
    businessCode: Int,
  ): Boolean {
    if (httpCode >= 500) return true
    return httpCode == 0 || httpCode == 408 || httpCode == 429 || businessCode == -1
  }

  private fun readStream(inputStream: InputStream?): String {
    if (inputStream == null) return ""
    val reader = BufferedReader(InputStreamReader(inputStream, StandardCharsets.UTF_8))
    val builder = StringBuilder()
    var line: String?
    while (reader.readLine().also { line = it } != null) {
      builder.append(line)
    }
    reader.close()
    return builder.toString()
  }

  private fun getDurationMs(): Long {
    val p = player ?: return max(0L, currentMetadata.durationMs)
    val duration = p.duration
    if (duration > 0) {
      cachedDurationMs = duration
      return duration
    }
    return max(0L, currentMetadata.durationMs)
  }

  private fun getPositionMs(): Long {
    // 播放线程外禁止读 player，返回 250ms tick 维护的快照
    if (!onPlaybackLooper()) return max(0L, lastKnownPositionMs)
    val p = player ?: return max(0L, lastKnownPositionMs)

    val playerPositionMs = max(0L, p.currentPosition)
    if (pendingSeekPositionMs != C.TIME_UNSET) {
      val now = System.currentTimeMillis()
      if (now > pendingSeekDeadlineMs) {
        clearPendingSeek()
      } else if (playerPositionMs + 250L < pendingSeekPositionMs) {
        return max(0L, lastKnownPositionMs)
      } else {
        // 位置已追上目标，seek 落定即结束待定：线程外插值时钟的冻结必须随落定解除，
        // 否则会一直冻结到 4s 宽限期结束，表现为 seek 后歌词扫光定格数秒
        clearPendingSeek()
      }
    }

    updateLastKnownPosition(playerPositionMs)
    return playerPositionMs
  }

  private fun beginPendingSeek(positionMs: Long) {
    pendingSeekPositionMs = max(0L, positionMs)
    pendingSeekDeadlineMs = System.currentTimeMillis() + SEEK_STATE_GRACE_MS
    updateLastKnownPosition(pendingSeekPositionMs)
  }

  private fun clearPendingSeek() {
    pendingSeekPositionMs = C.TIME_UNSET
    pendingSeekDeadlineMs = 0L
  }

  private fun rememberReportedPosition(positionMs: Long) {
    val safePositionMs = max(0L, positionMs)
    if (pendingSeekPositionMs != C.TIME_UNSET) {
      val now = System.currentTimeMillis()
      if (now > pendingSeekDeadlineMs) {
        clearPendingSeek()
      } else if (safePositionMs + 250L < pendingSeekPositionMs) {
        return
      } else {
        // 报告位置已追上目标（如 seek 完成的位置不连续事件），立即结束待定，解除插值冻结
        clearPendingSeek()
      }
    }
    updateLastKnownPosition(safePositionMs)
  }

  private fun safeText(
    value: String?,
    fallback: String,
  ): String = if (value.isNullOrBlank()) fallback else value

  @Synchronized
  fun showDynamicIsland() {
    val intent = Intent(appContext, DynamicIslandService::class.java)
    try {
      appContext.startService(intent)
    } catch (error: Exception) {
      // 应用退后台时 startService 受后台启动限制抛异常，回滚开关，
      // 由调用方随后的通知与事件同步按关闭状态收敛
      desktopLyricEnabled = false
    }
  }

  @Synchronized
  fun hideDynamicIsland() {
    dynamicIslandService = null
    bufferedLrcJson = null
    bufferedYrcJson = null
    val intent = Intent(appContext, DynamicIslandService::class.java)
    appContext.stopService(intent)
  }

  @Synchronized
  fun attachDynamicIslandService(service: DynamicIslandService) {
    dynamicIslandService = service
    bufferedLyricConfig?.let { service.applyConfig(it) }
    if (bufferedLrcJson != null || bufferedYrcJson != null) {
      service.pushLyrics(bufferedLrcJson, bufferedYrcJson)
    }
    if (bufferedSongName != null) {
      service.pushSongInfo(bufferedSongName, bufferedArtist)
    }
    service.pushCover(bufferedCoverBitmap)
    service.pushProgress(bufferedTimeMs, bufferedPlaying)
  }

  @Synchronized
  fun detachDynamicIslandService(service: DynamicIslandService) {
    if (dynamicIslandService === service) dynamicIslandService = null
  }

  @Synchronized
  fun updateDynamicIslandData(
    lrcJson: String?,
    yrcJson: String?,
  ) {
    bufferedLrcJson = lrcJson
    bufferedYrcJson = yrcJson
    val activeJson = if (yrcJson.isNullOrEmpty() || yrcJson == "[]") lrcJson else yrcJson
    carLyricState.applyTimeline(parseCarBluetoothLyricLines(activeJson), currentMetadata.songId)
    refreshCarBluetoothLyric()
    dynamicIslandService?.pushLyrics(lrcJson, yrcJson)
  }

  @Synchronized
  fun updateDynamicIslandProgress(
    timeMs: Long,
    playing: Boolean,
  ) {
    pushDynamicIslandProgress(timeMs, playing)
  }

  private fun pushDynamicIslandProgress(
    timeMs: Long,
    playing: Boolean,
  ) {
    bufferedTimeMs = timeMs
    bufferedPlaying = playing
    dynamicIslandService?.pushProgress(timeMs, playing)
  }

  @Synchronized
  fun updateDynamicIslandSongInfo(
    name: String?,
    artist: String?,
  ) {
    bufferedSongName = name
    bufferedArtist = artist
    dynamicIslandService?.pushSongInfo(name, artist)
  }

  @Synchronized
  fun updateDynamicIslandConfig(config: JSONObject?) {
    bufferedLyricConfig = config
    dynamicIslandService?.applyConfig(config)
  }

  @Synchronized
  fun isDynamicIslandRunning(): Boolean = dynamicIslandService != null

  /** 同步应用前后台状态；回到前台时隐藏悬浮窗，切到后台时重新挂载窗口 */
  @Synchronized
  fun updateAppForegroundState(foreground: Boolean) {
    if (appInForeground == foreground) return
    appInForeground = foreground
    dynamicIslandService?.setAppForeground(foreground)
  }

  @Synchronized
  fun isAppInForeground(): Boolean = appInForeground

  fun emitDynamicIslandClosed() {
    desktopLyricEnabled = false
    updateMediaSessionButtons()
    updateNotification()
    emitCustomAction("dynamicIsland", null, null, false, null, true, null)
  }

  /**
   * 解析下载 URL，对齐 PC 端 [resolveNeteaseDownloadUrl] 流程
   * @param songId 网易云 songId
   * @param usePlayback true 时跳过下载接口、直接用播放接口（模拟播放下载）
   * @return 下载 URL 结果（含格式/体积）；无可用源返 null
   */
  fun resolveDownloadUrl(
    songId: Long,
    usePlayback: Boolean,
  ): DownloadUrlResult? = urlResolver.resolveDownloadUrlSync(songId, usePlayback)

  class TrackMetadata {
    var songId: Long = 0
    var sourceId: String = ""
    var extId: String? = null
    var mediaId: String? = null
    var albumId: String? = null
    var durationMs: Long = 0
    var canLike: Boolean = false
    var liked: Boolean = false
    var title: String = ""
    var artist: String = ""
    var album: String = ""
    var coverUrl: String = ""
    var url: String = ""

    /** 前端推送元数据时携带的播放代次，用于丢弃解冻后滞后的旧曲更新 */
    var playbackGeneration: Long = 0L

    /** 音源平台标识（netease / qqmusic / kugou 等），原生补词与直链解析按平台取源 */
    var source: String = ""

    /** 跨平台曲目身份键（NCM / QM / KG 均唯一标识） */
    fun trackKey(): String =
      when {
        source.isNotEmpty() && sourceId.isNotEmpty() -> "$source:$sourceId"
        songId > 0L -> "netease:$songId"
        else -> ""
      }

    fun copy(): TrackMetadata {
      val copy = TrackMetadata()
      copy.songId = songId
      copy.sourceId = sourceId
      copy.extId = extId
      copy.mediaId = mediaId
      copy.albumId = albumId
      copy.durationMs = durationMs
      copy.canLike = canLike
      copy.liked = liked
      copy.title = title
      copy.artist = artist
      copy.album = album
      copy.coverUrl = coverUrl
      copy.url = url
      copy.source = source
      copy.playbackGeneration = playbackGeneration
      return copy
    }
  }

  private class FavoriteRequestResult private constructor(
    val success: Boolean,
    val message: String?,
  ) {
    companion object {
      fun success(): FavoriteRequestResult = FavoriteRequestResult(true, null)

      fun failure(message: String): FavoriteRequestResult = FavoriteRequestResult(false, message)
    }
  }
}
