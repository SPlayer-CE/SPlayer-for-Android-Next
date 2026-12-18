package top.imsyy.splayer_next.android.update

import android.content.Context
import com.getcapacitor.Bridge
import com.getcapacitor.ProcessedRoute
import com.getcapacitor.RouteProcessor
import java.io.File

/**
 * 资源路由处理器：让差量 bundle 与 APK 内置资源叠加生效。
 *
 * 差量下载只把「变化的文件」写入覆盖层，未变化的文件并不在其中；而 Capacitor 的
 * [com.getcapacitor.Bridge.setServerBasePath] 只从单一目录找文件、不回退，直接切换会让
 * 未变化的资源全部 404。这里保持 Capacitor 默认的 assets 托管不变，逐请求决定来源：
 * 覆盖层有该文件 → 读覆盖层；没有 → 回退 APK 内置 assets/public。
 *
 * 是否启用以 Capacitor 持久化的 serverBasePath 为准（与 WebView 冷启动恢复同一份状态）：
 * APK 升级时 Capacitor 判定为新二进制会清空该键，覆盖层随之自动失效，不会让旧 bundle
 * 叠加到新原生之上。
 */
class WebAssetOverlayRouteProcessor(
  context: Context,
  builtinAssetRoot: String = BUILTIN_ASSET_ROOT,
) : RouteProcessor {
  private val prefs = context.getSharedPreferences(CAP_WEBVIEW_PREFS, Context.MODE_PRIVATE)

  /** 已解析的覆盖层根目录；随 serverBasePath 变化重新解析 */
  private var overlayRoot: File? = null
  private var overlayRootPath: String? = null

  /** 内置资源在 assets 下的根目录 */
  private val builtinRoot = builtinAssetRoot.trimEnd('/')

  override fun process(
    basePath: String,
    path: String,
  ): ProcessedRoute = resolve(currentOverlayRoot(), path, builtinRoot).toProcessedRoute()

  /**
   * 读取当前生效的覆盖层根目录。
   *
   * @return 覆盖层 public 目录；未启用或目录已被清理时返回 null（全部回退内置）
   */
  private fun currentOverlayRoot(): File? {
    val configured = prefs.getString(CAP_SERVER_PATH, null)
    if (configured.isNullOrEmpty()) {
      overlayRoot = null
      overlayRootPath = null
      return null
    }
    if (configured != overlayRootPath || overlayRoot == null) {
      val dir = File(configured)
      // 目录可能已被 cleanupOldVersions 移除：不存在即视为未启用
      overlayRoot = if (dir.isDirectory) dir else null
      overlayRootPath = configured
    }
    return overlayRoot
  }

  companion object {
    /** Capacitor 内部代理路径前缀：本地文件/内容 URI 由原生直接打开，不得进入资源覆盖层路由 */
    private val CAPACITOR_PROXY_PREFIXES =
      listOf(
        Bridge.CAPACITOR_FILE_START,
        Bridge.CAPACITOR_CONTENT_START,
        Bridge.CAPACITOR_HTTP_INTERCEPTOR_START,
      )

    /** 与 [WebAssetOverlay] 写入 Capacitor 的同一份偏好键 */
    private const val CAP_WEBVIEW_PREFS = "CapWebViewSettings"
    private const val CAP_SERVER_PATH = "serverBasePath"

    /** APK 内置 Web 资源在 assets 下的根目录（webDir = dist/capacitor 经 cap sync 落盘） */
    const val BUILTIN_ASSET_ROOT = "public"

    /**
     * 纯函数路由决策（不依赖 Android，便于单测）。
     *
     * @param overlayRoot 生效中的覆盖层 public 目录，null 表示未启用
     * @param path 请求路径（以 / 开头的 URL path）
     * @param builtinAssetRoot 内置资源在 assets 下的根目录
     * @return 命中覆盖层的文件，或回退内置资源的 asset 相对路径
     */
    fun resolve(
      overlayRoot: File?,
      path: String,
      builtinAssetRoot: String,
    ): OverlayRoute {
      if (CAPACITOR_PROXY_PREFIXES.any { path.startsWith(it) }) {
        return OverlayRoute.Passthrough(path)
      }
      val file = overlayRoot?.let { resolveUnder(it, path) }
      if (file != null && file.isFile) return OverlayRoute.OverlayFile(file)
      return OverlayRoute.Builtin(builtinAssetRoot.trimEnd('/') + normalizeRequestPath(path))
    }

    /**
     * 把请求路径解析为覆盖层内的文件，并拒绝逃逸出覆盖层根目录的路径。
     *
     * @param root 覆盖层 public 目录
     * @param path 请求路径（以 / 开头的 URL path）
     * @return 覆盖层内的文件；路径逃逸时返回 null
     */
    private fun resolveUnder(
      root: File,
      path: String,
    ): File? {
      val relative = path.trimStart('/')
      if (relative.isEmpty()) return null
      // canonical 会解析掉 .. 与符号链接，再逐级向上找是否仍在 root 内（不依赖路径分隔符字面量）
      val rootPath = root.canonicalFile.path
      var current = File(root, relative).canonicalFile
      while (current != null) {
        if (current.path == rootPath) return File(root, relative)
        current = current.parentFile
      }
      return null
    }

    /** 归一化为可直接拼在 asset 根后面的路径：保证以 / 开头且不含重复斜杠 */
    private fun normalizeRequestPath(path: String): String = "/" + path.trimStart('/')
  }
}

/** 路由决策结果 */
sealed class OverlayRoute {
  /** 命中覆盖层：Capacitor 读文件系统的绝对路径 */
  data class OverlayFile(val file: File) : OverlayRoute()

  /** 回退内置：APK assets 内的完整相对路径（已含 public 前缀） */
  data class Builtin(val assetPath: String) : OverlayRoute()

  /** Capacitor 内部代理路径：保持原路径交给 Capacitor 自行处理 */
  data class Passthrough(
    val path: String,
  ) : OverlayRoute()

  /**
   * 转换为 Capacitor 的路由描述。
   *
   * 两类来源都给出完整路径并忽略 basePath：Capacitor 在恢复 serverBasePath 后会把
   * basePath 切成覆盖层目录，若回退分支依赖它拼接，内置资源路径会被拼到覆盖层之下。
   */
  fun toProcessedRoute(): ProcessedRoute {
    val route = ProcessedRoute()
    when (this) {
      is OverlayFile -> {
        route.path = file.absolutePath
        route.isAsset = false
      }
      is Builtin -> {
        route.path = assetPath
        route.isAsset = true
      }
      is Passthrough -> {
        route.path = path
        route.isAsset = false
      }
    }
    route.isIgnoreAssetPath = true
    return route
  }
}
