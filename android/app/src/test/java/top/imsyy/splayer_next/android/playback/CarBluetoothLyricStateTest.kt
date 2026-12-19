package top.imsyy.splayer_next.android.playback

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 车机蓝牙歌词运行时状态测试：时间轴归属、去重、推进与标题替换规则。 */
class CarBluetoothLyricStateTest {
  private fun state(enabled: Boolean = true): CarBluetoothLyricState = CarBluetoothLyricState().apply { this.enabled = enabled }

  @Test
  fun `advances line by position boundary and stays on last line`() {
    val state = state()
    state.applyTimeline(
      listOf(CarLyricLine(1000L, "第一行"), CarLyricLine(3000L, "第二行")),
      42L,
    )

    assertFalse(state.advance(999L))
    assertEquals("", state.line)
    assertTrue(state.advance(1000L))
    assertEquals("第一行", state.line)
    assertFalse(state.advance(2999L))
    assertTrue(state.advance(3000L))
    assertEquals("第二行", state.line)
    assertFalse(state.advance(9000L))
    assertEquals("第二行", state.line)
  }

  @Test
  fun `advance can move backward after seek`() {
    val state = state()
    state.applyTimeline(listOf(CarLyricLine(1000L, "第一行"), CarLyricLine(3000L, "第二行")), 42L)
    assertTrue(state.advance(3500L))
    assertEquals("第二行", state.line)

    assertTrue(state.advance(1200L))
    assertEquals("第一行", state.line)
  }

  @Test
  fun `seek before first line clears current line`() {
    val state = state()
    state.applyTimeline(listOf(CarLyricLine(1000L, "第一行")), 42L)
    assertTrue(state.advance(1500L))
    assertEquals("第一行", state.line)

    assertTrue(state.advance(500L))
    assertEquals("", state.line)
    assertNull(state.titleFor(true))
    assertFalse(state.advance(600L))
  }

  @Test
  fun `empty timeline does not overwrite existing timeline of same song`() {
    val state = state()
    state.applyTimeline(listOf(CarLyricLine(0L, "保留歌词")), 7L)
    assertTrue(state.advance(0L))
    assertEquals("保留歌词", state.line)

    state.applyTimeline(emptyList(), 7L)

    assertTrue(state.isOwnedBy(7L))
    assertEquals("保留歌词", state.line)
    assertFalse(state.advance(0L))
  }

  @Test
  fun `timeline replacement resets current line and another song clears ownership`() {
    val state = state()
    state.applyTimeline(listOf(CarLyricLine(0L, "旧歌歌词")), 7L)
    assertTrue(state.advance(0L))

    state.applyTimeline(listOf(CarLyricLine(0L, "新歌歌词")), 8L)
    assertFalse(state.isOwnedBy(7L))
    assertTrue(state.isOwnedBy(8L))
    assertEquals("", state.line)

    state.applyTimeline(emptyList(), 9L)
    assertFalse(state.hasTimeline)
    assertFalse(state.isOwnedBy(8L))
    assertEquals("", state.line)
  }

  @Test
  fun `title only replaces song name while enabled playing and line present`() {
    val state = state(enabled = false)
    state.applyTimeline(listOf(CarLyricLine(0L, "当前歌词")), 1L)
    state.advance(0L)

    assertNull(state.titleFor(true))
    state.enabled = true
    assertNull(state.titleFor(false))
    assertEquals("当前歌词", state.titleFor(true))
  }

  @Test
  fun `zero song id with timeline is still treated as owned`() {
    val state = state()
    assertFalse(state.isOwnedBy(0L))

    state.applyTimeline(listOf(CarLyricLine(0L, "非数字ID歌词")), 0L)

    assertTrue(state.isOwnedBy(0L))
    assertFalse(state.beginFetch(0L))
  }

  @Test
  fun `begin fetch dedupes in-flight request and respects owned timeline`() {
    val state = state()
    assertTrue(state.beginFetch(9L))
    assertFalse(state.beginFetch(9L))
    state.endFetch(9L)
    assertTrue(state.beginFetch(9L))

    state.applyTimeline(listOf(CarLyricLine(0L, "歌词")), 9L)
    state.endFetch(9L)
    assertFalse(state.beginFetch(9L))
  }

  @Test
  fun `clear resets timeline line and ownership`() {
    val state = state()
    state.applyTimeline(listOf(CarLyricLine(0L, "歌词")), 3L)
    state.advance(0L)

    state.clear()

    assertFalse(state.hasTimeline)
    assertFalse(state.isOwnedBy(3L))
    assertEquals("", state.line)
    assertFalse(state.advance(0L))
  }
}
