package top.imsyy.splayer_next.android.playback

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 车机歌词原生时间轴解析测试：LRC、逐字格式与平台来源判定。 */
class CarLyricTimelineTest {
  @Test
  fun `parses standard lrc with multiple timestamps and metadata`() {
    val lines =
      CarLyricTimeline.parse(
        """
        [ti:测试]
        [00:01.20]第一行
        [00:02.5][00:03.05]重复行
        [01:02.345]第三行
        """.trimIndent(),
      )

    assertEquals(
      listOf(
        CarLyricLine(1200L, "第一行"),
        CarLyricLine(2500L, "重复行"),
        CarLyricLine(3050L, "重复行"),
        CarLyricLine(62345L, "第三行"),
      ),
      lines,
    )
  }

  @Test
  fun `parses word by word lyric lines and strips word tags`() {
    val lines =
      CarLyricTimeline.parse(
        """
        [1000,500](1000,200,0)你(1200,300,0)好
        [2500,400]<2500,200,0>世<2700,200,0>界
        """.trimIndent(),
      )

    assertEquals(
      listOf(
        CarLyricLine(1000L, "你好"),
        CarLyricLine(2500L, "世界"),
      ),
      lines,
    )
  }

  @Test
  fun `sorts parsed lines by start time and ignores invalid lines`() {
    val lines =
      CarLyricTimeline.parse(
        """
        [ar:歌手]
        plain text
        [00:05.00]后出现
        [:]
        [abc]
        [00:01.00]先出现
        [00:09.00]
        """.trimIndent(),
      )

    assertEquals(
      listOf(
        CarLyricLine(1000L, "先出现"),
        CarLyricLine(5000L, "后出现"),
      ),
      lines,
    )
  }

  @Test
  fun `resolves only supported platforms for online fallback`() {
    assertEquals("netease", CarLyricTimeline.resolvePlatform("netease"))
    assertEquals("qqmusic", CarLyricTimeline.resolvePlatform("qqmusic"))
    assertEquals("kugou", CarLyricTimeline.resolvePlatform("kugou"))
    assertNull(CarLyricTimeline.resolvePlatform("local"))
    assertNull(CarLyricTimeline.resolvePlatform("streaming"))
    assertNull(CarLyricTimeline.resolvePlatform(""))
  }
}
