package top.imsyy.splayer_next.android.update

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * 覆盖层路由决策测试：差量 bundle 只含变化文件，未变化的文件必须回退内置 assets，
 * 否则切换后未变化资源 404（白屏）。
 */
class WebAssetOverlayRouteProcessorTest {
  @get:Rule
  val tempFolder = TemporaryFolder()

  private val builtin = WebAssetOverlayRouteProcessor.BUILTIN_ASSET_ROOT

  private var overlaySeq = 0

  private fun overlayWith(vararg files: String): File {
    // 同一用例内可能建多个覆盖层，目录名必须唯一
    val root = tempFolder.newFolder("overlay-public-${overlaySeq++}")
    files.forEach { rel ->
      val f = File(root, rel)
      f.parentFile?.mkdirs()
      f.writeText("overlay:$rel")
    }
    return root
  }

  @Test
  fun `disabled overlay falls back to builtin assets`() {
    val route = WebAssetOverlayRouteProcessor.resolve(null, "/assets/a.js", builtin)
    assertEquals(OverlayRoute.Builtin("public/assets/a.js"), route)
  }

  @Test
  fun `file present in overlay is served from overlay`() {
    val root = overlayWith("index.html", "assets/changed.js")
    val route = WebAssetOverlayRouteProcessor.resolve(root, "/assets/changed.js", builtin)
    assertTrue(route is OverlayRoute.OverlayFile)
    assertEquals(File(root, "assets/changed.js").canonicalFile, (route as OverlayRoute.OverlayFile).file.canonicalFile)
  }

  @Test
  fun `file missing from overlay falls back to builtin assets`() {
    // 差量 bundle 只有 index.html；未变化的 assets/unchanged.js 不在其中
    val root = overlayWith("index.html")
    val route = WebAssetOverlayRouteProcessor.resolve(root, "/assets/unchanged.js", builtin)
    assertEquals(OverlayRoute.Builtin("public/assets/unchanged.js"), route)
  }

  @Test
  fun `index html follows the same rule for spa fallback`() {
    val withIndex = overlayWith("index.html")
    assertTrue(
      WebAssetOverlayRouteProcessor.resolve(withIndex, "/index.html", builtin) is OverlayRoute.OverlayFile,
    )
    val withoutIndex = overlayWith("assets/a.js")
    assertEquals(
      OverlayRoute.Builtin("public/index.html"),
      WebAssetOverlayRouteProcessor.resolve(withoutIndex, "/index.html", builtin),
    )
  }

  @Test
  fun `path traversal never escapes the overlay root`() {
    // 覆盖层外的同名文件存在，也不能被路由到
    val secret = tempFolder.newFile("secret.txt")
    secret.writeText("secret")
    val root = overlayWith("index.html")
    val route = WebAssetOverlayRouteProcessor.resolve(root, "/../secret.txt", builtin)
    assertEquals(OverlayRoute.Builtin("public/../secret.txt"), route)
  }

  @Test
  fun `overlay root itself is not served as a file`() {
    val root = overlayWith("index.html")
    assertTrue(WebAssetOverlayRouteProcessor.resolve(root, "/", builtin) is OverlayRoute.Builtin)
  }

  @Test
  fun `capacitor internal proxy paths bypass overlay routing`() {
    val root = overlayWith("index.html")
    val filePath = "/_capacitor_file_/data/user/0/top.imsyy.splayer_next/cache/local-covers/cover.jpg"
    val contentPath = "/_capacitor_content_/media/external/images/cover.jpg"
    for (path in listOf(filePath, contentPath)) {
      val route = WebAssetOverlayRouteProcessor.resolve(root, path, builtin)
      assertEquals(OverlayRoute.Passthrough(path), route)
      val processed = route.toProcessedRoute()
      assertEquals(path, processed.path)
      assertEquals(false, processed.isAsset)
      assertEquals(true, processed.isIgnoreAssetPath)
    }
  }

  @Test
  fun `overlay route maps to filesystem path and builtin route maps to asset`() {
    val root = overlayWith("assets/changed.js")
    val overlay = WebAssetOverlayRouteProcessor.resolve(root, "/assets/changed.js", builtin).toProcessedRoute()
    assertEquals(File(root, "assets/changed.js").absolutePath, overlay.path)
    assertEquals(false, overlay.isAsset)
    // 两类都必须忽略 basePath：Capacitor 恢复 serverBasePath 后 basePath 已是覆盖层目录
    assertEquals(true, overlay.isIgnoreAssetPath)

    val builtinRoute =
      WebAssetOverlayRouteProcessor.resolve(root, "/assets/unchanged.js", builtin).toProcessedRoute()
    assertEquals("public/assets/unchanged.js", builtinRoute.path)
    assertEquals(true, builtinRoute.isAsset)
    assertEquals(true, builtinRoute.isIgnoreAssetPath)
  }
}
