package top.imsyy.splayer_next.android

import android.app.Activity
import android.content.Intent
import android.os.Process
import android.util.Log
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import top.imsyy.splayer_next.android.playback.PlaybackManager

/**
 * 诊断日志导出插件。
 *
 * 收集设备环境、播放状态、前端 WebView 日志与本进程最近的 logcat 输出，落盘到缓存目录后走系统分享；
 * 设备上没有可接收分享的应用时，退化为系统「保存到文件」选择器。
 *
 * 注：Android 4.1+ 起应用只能读取自身的日志，无需 READ_LOGS 权限。
 */
@CapacitorPlugin(name = "AndroidLogExport")
class AndroidLogExportPlugin : Plugin() {
  private companion object {
    const val TAG = "AndroidLogExport"
    const val LOG_DIR = "logs"
    const val AUTHORITY_SUFFIX = ".fileprovider"
    const val LOGCAT_LINE_LIMIT = "5000"
    const val SAVE_CALLBACK = "onSaveLogResult"
    const val FRONTEND_LOG_KEY = "frontendLogs"
  }

  /** 走「保存到文件」分支时暂存的日志文件，供结果回调读取 */
  private var pendingLogFile: File? = null

  @PluginMethod
  fun exportRecentLogs(call: PluginCall) {
    val frontendLogs = call.getString(FRONTEND_LOG_KEY).orEmpty()
    // 读取 logcat 与系统状态属于阻塞操作，放到后台线程避免占用桥接线程
    Thread {
      try {
        val file = buildLogFile(frontendLogs)
        runOnUiThread { presentLogFile(call, file) }
      } catch (error: Exception) {
        Log.w(TAG, "export recent logs failed", error)
        call.reject("LOG_EXPORT_FAILED", error)
      }
    }.apply {
      name = "SPlayerLogExport"
      isDaemon = true
      start()
    }
  }

  /** 切主线程执行；Activity 不可用时就地执行 */
  private fun runOnUiThread(action: () -> Unit) {
    val currentActivity = activity
    if (currentActivity == null) {
      action()
      return
    }
    currentActivity.runOnUiThread(action)
  }

  private fun presentLogFile(
    call: PluginCall,
    file: File,
  ) {
    val result = JSObject()
    result.put("path", file.absolutePath)
    result.put("name", file.name)

    val send = buildShareIntent(file)
    if (send != null) {
      activity?.startActivity(Intent.createChooser(send, "分享日志"))
      call.resolve(result)
      return
    }

    // 无分享目标：交给用户自行选择保存位置
    val save =
      Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "text/plain"
        putExtra(Intent.EXTRA_TITLE, file.name)
      }
    pendingLogFile = file
    startActivityForResult(call, save, SAVE_CALLBACK)
  }

  /** 构建分享 Intent；无可接收应用时返回 null */
  private fun buildShareIntent(file: File): Intent? {
    val currentActivity = activity ?: return null
    return try {
      val uri = FileProvider.getUriForFile(context, context.packageName + AUTHORITY_SUFFIX, file)
      val send =
        Intent(Intent.ACTION_SEND).apply {
          type = "text/plain"
          putExtra(Intent.EXTRA_STREAM, uri)
          putExtra(Intent.EXTRA_SUBJECT, file.name)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
      if (send.resolveActivity(currentActivity.packageManager) == null) null else send
    } catch (error: Exception) {
      Log.w(TAG, "build share intent failed", error)
      null
    }
  }

  /** 「保存到文件」结果：把缓存日志复制到用户选定的 URI */
  @ActivityCallback
  private fun onSaveLogResult(
    call: PluginCall?,
    result: ActivityResult,
  ) {
    val file = pendingLogFile
    pendingLogFile = null
    if (call == null) return

    val target = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || target == null || file == null) {
      // 用户取消保存：仍返回文件路径，便于通过其他方式取用
      val cancelled = JSObject()
      cancelled.put("cancelled", true)
      if (file != null) {
        cancelled.put("path", file.absolutePath)
        cancelled.put("name", file.name)
      }
      call.resolve(cancelled)
      return
    }

    try {
      context.contentResolver.openOutputStream(target)?.use { output ->
        file.inputStream().use { input -> input.copyTo(output) }
      }
      val saved = JSObject()
      saved.put("path", target.toString())
      saved.put("name", file.name)
      saved.put("saved", true)
      call.resolve(saved)
    } catch (error: Exception) {
      Log.w(TAG, "save log file failed", error)
      call.reject("LOG_SAVE_FAILED", error)
    }
  }

  /** 组装日志文件：头部信息 + 环境 + 播放状态 + 前端日志 + 最近 logcat 输出 */
  private fun buildLogFile(frontendLogs: String): File {
    val dir = File(context.cacheDir, LOG_DIR)
    if (!dir.exists()) dir.mkdirs()
    val now = Date()
    val stamp = formatDate(now.time, "yyyyMMdd-HHmmss")
    val file = File(dir, "splayer-log-$stamp.txt")

    val builder = StringBuilder()
    builder.append("=== SPlayer 诊断日志 ===\n")
    builder.append("生成时间: ${formatDate(now.time, "yyyy-MM-dd HH:mm:ss")}\n")
    builder.append(
      "应用版本: ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})" +
        "${if (BuildConfig.DEBUG) " debug" else ""}\n",
    )
    builder.append("包名: ${context.packageName}\n")
    builder.append("进程: pid=${Process.myPid()}\n")
    appendPackageInfo(builder)
    DiagnosticLogInfo.appendDeviceInfo(context, builder)
    DiagnosticLogInfo.appendRuntimeInfo(context, builder)
    appendPlaybackState(builder)
    appendFrontendLogs(builder, frontendLogs)
    builder.append("\n=== logcat (最近 $LOGCAT_LINE_LIMIT 行) ===\n")
    builder.append(readLogcat())

    file.writeText(builder.toString())
    return file
  }

  private fun appendPackageInfo(builder: StringBuilder) {
    try {
      val info = context.packageManager.getPackageInfo(context.packageName, 0)
      builder.append("首次安装: ${formatDate(info.firstInstallTime, "yyyy-MM-dd HH:mm")}\n")
      builder.append("最近更新: ${formatDate(info.lastUpdateTime, "yyyy-MM-dd HH:mm")}\n")
    } catch (error: Exception) {
      builder.append("安装时间: 读取失败(${error.javaClass.simpleName})\n")
    }
  }

  private fun appendPlaybackState(builder: StringBuilder) {
    builder.append("\n=== 播放状态 ===\n")
    val manager = PlaybackManager.getExistingInstance()
    if (manager == null) {
      builder.append("播放引擎尚未初始化\n")
      return
    }
    try {
      builder.append(manager.describeDiagnostics())
    } catch (error: Exception) {
      builder.append("播放状态读取失败: ${error.javaClass.simpleName}: ${error.message ?: ""}\n")
    }
  }

  private fun appendFrontendLogs(
    builder: StringBuilder,
    frontendLogs: String,
  ) {
    builder.append("\n=== WebView 前端日志 ===\n")
    if (frontendLogs.isBlank()) {
      builder.append("(无)\n")
      return
    }
    builder.append(frontendLogs)
    if (!frontendLogs.endsWith("\n")) builder.append('\n')
  }

  private fun formatDate(
    timeMs: Long,
    pattern: String,
  ): String = SimpleDateFormat(pattern, Locale.US).format(Date(timeMs))

  /** 依次降级尝试带 pid / 行数限制的 logcat，全部失败时返回说明文本 */
  private fun readLogcat(): String {
    val pid = Process.myPid().toString()
    val commands =
      listOf(
        listOf("logcat", "-d", "-v", "threadtime", "-t", LOGCAT_LINE_LIMIT, "--pid", pid),
        listOf("logcat", "-d", "-v", "threadtime", "-t", LOGCAT_LINE_LIMIT),
        listOf("logcat", "-d", "-v", "threadtime"),
      )
    for (command in commands) {
      try {
        val process = ProcessBuilder(command).redirectErrorStream(true).start()
        val text = process.inputStream.bufferedReader().use { it.readText() }
        process.waitFor()
        if (text.isNotBlank()) return text
      } catch (ignored: Exception) {
        // 换下一种参数组合重试
      }
    }
    return "(logcat 不可用)\n"
  }
}
