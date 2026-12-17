package top.imsyy.splayer_next.android

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.StatFs
import android.webkit.WebView
import java.util.Locale
import java.util.TimeZone

/** 收集诊断日志所需的设备、系统与运行状态信息，单项失败时写入错误说明而不中断导出。 */
internal object DiagnosticLogInfo {
  private val audioDeviceNames =
    mapOf(
      AudioDeviceInfo.TYPE_BUILTIN_SPEAKER to "speaker",
      AudioDeviceInfo.TYPE_BUILTIN_EARPIECE to "earpiece",
      AudioDeviceInfo.TYPE_WIRED_HEADSET to "wired-headset",
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES to "wired-headphones",
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP to "bluetooth-a2dp",
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO to "bluetooth-sco",
      AudioDeviceInfo.TYPE_HDMI to "hdmi",
      AudioDeviceInfo.TYPE_USB_DEVICE to "usb-device",
      AudioDeviceInfo.TYPE_USB_HEADSET to "usb-headset",
      AudioDeviceInfo.TYPE_LINE_ANALOG to "line-analog",
      AudioDeviceInfo.TYPE_LINE_DIGITAL to "line-digital",
      AudioDeviceInfo.TYPE_TELEPHONY to "telephony",
      AudioDeviceInfo.TYPE_HDMI_ARC to "hdmi-arc",
    )

  fun appendDeviceInfo(
    context: Context,
    builder: StringBuilder,
  ) {
    val metrics = context.resources.displayMetrics
    val config = context.resources.configuration
    val orientation =
      when (config.orientation) {
        Configuration.ORIENTATION_LANDSCAPE -> "横屏"
        Configuration.ORIENTATION_PORTRAIT -> "竖屏"
        else -> "未确定"
      }
    builder.append("\n=== 设备与环境 ===\n")
    builder.append("厂商/品牌: ${Build.MANUFACTURER} / ${Build.BRAND}\n")
    builder.append("型号: ${Build.MODEL} (device=${Build.DEVICE}, product=${Build.PRODUCT})\n")
    builder.append("硬件: ${Build.BOARD} / ${Build.HARDWARE}\n")
    builder.append("系统: Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})\n")
    builder.append("安全补丁: ${Build.VERSION.SECURITY_PATCH}\n")
    builder.append("系统构建: ${Build.ID} / ${Build.DISPLAY} / ${Build.VERSION.INCREMENTAL}\n")
    builder.append("Fingerprint: ${Build.FINGERPRINT}\n")
    builder.append("内核: ${System.getProperty("os.version") ?: "unknown"}\n")
    builder.append("ABI: ${Build.SUPPORTED_ABIS.joinToString(", ")}\n")
    builder.append("语言/时区: ${Locale.getDefault().toLanguageTag()} / ${TimeZone.getDefault().id}\n")
    builder.append("WebView: ${webViewSummary()}\n")
    builder.append(
      "屏幕: ${metrics.widthPixels}x${metrics.heightPixels}px @ ${metrics.densityDpi}dpi " +
        "density=${metrics.density} $orientation " +
        "(${config.screenWidthDp}x${config.screenHeightDp}dp)\n",
    )
    builder.append("字体缩放: ${config.fontScale}\n")
  }

  fun appendRuntimeInfo(
    context: Context,
    builder: StringBuilder,
  ) {
    builder.append("\n=== 运行状态 ===\n")
    val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
    if (activityManager != null) {
      val memoryInfo = ActivityManager.MemoryInfo()
      activityManager.getMemoryInfo(memoryInfo)
      builder.append(
        "系统内存: 可用 ${formatBytes(memoryInfo.availMem)} / 总 ${formatBytes(memoryInfo.totalMem)} " +
          "(低内存=${memoryInfo.lowMemory}, 阈值=${formatBytes(memoryInfo.threshold)})\n",
      )
      builder.append(
        "应用内存上限: ${activityManager.memoryClass} MB (large=${activityManager.largeMemoryClass} MB)\n",
      )
    }
    val runtime = Runtime.getRuntime()
    builder.append(
      "VM 内存: used=${formatBytes(runtime.totalMemory() - runtime.freeMemory())} " +
        "total=${formatBytes(runtime.totalMemory())} max=${formatBytes(runtime.maxMemory())}\n",
    )
    try {
      val stat = StatFs(context.filesDir.absolutePath)
      builder.append(
        "数据分区: 可用 ${formatBytes(stat.availableBytes)} / 总 ${formatBytes(stat.totalBytes)}\n",
      )
    } catch (error: Exception) {
      builder.append("数据分区: 读取失败(${error.javaClass.simpleName})\n")
    }
    appendBatteryInfo(context, builder)
    appendAudioInfo(context, builder)
    appendNetworkInfo(context, builder)
  }

  @Suppress("DEPRECATION")
  private fun appendBatteryInfo(
    context: Context,
    builder: StringBuilder,
  ) {
    try {
      val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
      if (intent == null) {
        builder.append("电量: unknown\n")
        return
      }
      val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
      val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
      val percent = if (level >= 0 && scale > 0) level * 100 / scale else -1
      val status = batteryStatusName(intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1))
      val plugged = batteryPluggedName(intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0))
      val tempTenths = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
      val tempText =
        if (tempTenths == Int.MIN_VALUE) {
          "unknown"
        } else {
          String.format(Locale.US, "%.1f°C", tempTenths / 10.0)
        }
      builder.append("电量: $percent% ($status, $plugged) 温度 $tempText\n")
    } catch (error: Exception) {
      builder.append("电量: 读取失败(${error.javaClass.simpleName})\n")
    }
  }

  private fun batteryStatusName(status: Int): String =
    when (status) {
      BatteryManager.BATTERY_STATUS_CHARGING -> "充电中"
      BatteryManager.BATTERY_STATUS_DISCHARGING -> "放电中"
      BatteryManager.BATTERY_STATUS_FULL -> "已充满"
      BatteryManager.BATTERY_STATUS_NOT_CHARGING -> "未充电"
      else -> "未知"
    }

  private fun batteryPluggedName(plugged: Int): String =
    when (plugged) {
      0 -> "未接电源"
      BatteryManager.BATTERY_PLUGGED_AC -> "AC"
      BatteryManager.BATTERY_PLUGGED_USB -> "USB"
      BatteryManager.BATTERY_PLUGGED_WIRELESS -> "无线"
      else -> "其他"
    }

  private fun appendAudioInfo(
    context: Context,
    builder: StringBuilder,
  ) {
    try {
      val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      if (audioManager == null) {
        builder.append("音频: 无法获取 AudioManager\n")
        return
      }
      val outputs =
        audioManager
          .getDevices(AudioManager.GET_DEVICES_OUTPUTS)
          .map { audioDeviceNames[it.type] ?: "type-${it.type}" }
          .distinct()
      val volume = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
      val maxVolume = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
      val sampleRate = audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE) ?: "unknown"
      val framesPerBuffer =
        audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER) ?: "unknown"
      builder.append(
        "音频输出: ${outputs.joinToString(", ").ifEmpty { "unknown" }}; " +
          "媒体音量=$volume/$maxVolume; mode=${audioModeName(audioManager.mode)}\n",
      )
      builder.append(
        "音频参数: 原生采样率=${sampleRate}Hz, framesPerBuffer=$framesPerBuffer\n",
      )
    } catch (error: Exception) {
      builder.append("音频: 读取失败(${error.javaClass.simpleName})\n")
    }
  }

  private fun appendNetworkInfo(
    context: Context,
    builder: StringBuilder,
  ) {
    try {
      val connectivityManager =
        context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      if (connectivityManager == null) {
        builder.append("网络: unknown\n")
        return
      }
      val network = connectivityManager.activeNetwork
      if (network == null) {
        builder.append("网络: 无活动网络\n")
        return
      }
      val caps = connectivityManager.getNetworkCapabilities(network)
      if (caps == null) {
        builder.append("网络: 无能力信息\n")
        return
      }
      val transports = mutableListOf<String>()
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) transports.add("WIFI")
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) transports.add("CELLULAR")
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) transports.add("ETHERNET")
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH)) transports.add("BLUETOOTH")
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) transports.add("VPN")
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_LOWPAN)) transports.add("LOWPAN")
      val transportText = if (transports.isEmpty()) "UNKNOWN" else transports.joinToString("+")
      val validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
      val internet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      builder.append(
        "网络: $transportText validated=$validated internet=$internet " +
          "metered=${connectivityManager.isActiveNetworkMetered}\n",
      )
    } catch (error: Exception) {
      builder.append("网络: 读取失败(${error.javaClass.simpleName})\n")
    }
  }

  private fun webViewSummary(): String =
    try {
      val pkg = WebView.getCurrentWebViewPackage()
      if (pkg == null) "unknown" else "${pkg.packageName} ${pkg.versionName ?: ""}".trim()
    } catch (error: Exception) {
      "读取失败(${error.javaClass.simpleName})"
    }

  private fun audioModeName(mode: Int): String =
    when (mode) {
      AudioManager.MODE_NORMAL -> "NORMAL"
      AudioManager.MODE_RINGTONE -> "RINGTONE"
      AudioManager.MODE_IN_CALL -> "IN_CALL"
      AudioManager.MODE_IN_COMMUNICATION -> "IN_COMMUNICATION"
      else -> "UNKNOWN($mode)"
    }

  private fun formatBytes(bytes: Long): String {
    val gb = bytes / (1024.0 * 1024.0 * 1024.0)
    return if (gb >= 1.0) {
      String.format(Locale.US, "%.1f GB", gb)
    } else {
      String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    }
  }
}
