package top.imsyy.splayer_next.android.playback

/**
 * 车载蓝牙歌词的运行时状态与推进规则。
 *
 * 除 [enabled] / [line] 供线程外读取（MediaSession 命令查询、元数据构建）外，
 * 其余字段与读写都限定在播放线程，调用方需保证时序。
 */
internal class CarBluetoothLyricState {
  /** 车机歌词开关；MediaSession 命令查询可能在播放线程外读取 */
  @Volatile
  var enabled: Boolean = false

  /** 当前歌词行；跨线程用于构建 MediaSession 元数据 */
  @Volatile
  var line: String = ""
    private set

  private var timeline: List<CarLyricLine> = emptyList()
  private var index = -1

  /** 时间轴归属曲目：前端推送或原生取词成功后记录，用于去重与防串曲 */
  private var timelineSongId = 0L
  private var fetchingSongId = 0L

  val hasTimeline: Boolean
    get() = timeline.isNotEmpty()

  /**
   * 整条时间轴就位（前端推送或原生取词）。
   *
   * 同一曲目下空时间轴不覆盖已有内容：前端切歌时会先推一份空歌词重置，
   * 若原生兜底取词已先到，这份重置不能把它清掉。换曲由 [clear] 负责。
   */
  fun applyTimeline(
    lines: List<CarLyricLine>,
    songId: Long,
  ) {
    if (lines.isEmpty() && timelineSongId == songId && timeline.isNotEmpty()) return
    timeline = lines
    index = -1
    line = ""
    timelineSongId = songId
  }

  fun clear() {
    timeline = emptyList()
    index = -1
    line = ""
    timelineSongId = 0L
  }

  /** 时间轴是否已由该曲目提供且确有内容（空时间轴视为未提供，允许原生兜底取词） */
  fun isOwnedBy(songId: Long): Boolean = timelineSongId == songId && timeline.isNotEmpty()

  /** 标记开始取词；同一曲目已有内容或正在取词时返回 false */
  fun beginFetch(songId: Long): Boolean {
    if (isOwnedBy(songId) || (songId > 0L && songId == fetchingSongId)) return false
    fetchingSongId = songId
    return true
  }

  fun endFetch(songId: Long) {
    if (fetchingSongId == songId) fetchingSongId = 0L
  }

  /** 按播放位置推进歌词行；返回 true 表示歌词行已变化 */
  fun advance(positionMs: Long): Boolean {
    if (timeline.isEmpty()) return false
    var next = -1
    for (i in timeline.indices) {
      if (timeline[i].startMs <= positionMs) next = i else break
    }
    if (next < 0) {
      // 回退到首行之前要清空当前行，否则旧歌词会一直停留在车机屏幕上
      if (index == -1 && line.isEmpty()) return false
      index = -1
      line = ""
      return true
    }
    if (next == index) return false
    index = next
    line = timeline[next].text
    return true
  }

  /** 播放中且已有歌词行时用歌词行替换歌名；否则返回 null 由调用方回退真实歌名 */
  fun titleFor(playing: Boolean): String? {
    if (!enabled || !playing || line.isEmpty()) return null
    return line
  }
}
