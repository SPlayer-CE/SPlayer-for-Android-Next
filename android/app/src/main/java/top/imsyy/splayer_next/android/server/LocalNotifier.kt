package top.imsyy.splayer_next.android.server

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import top.imsyy.splayer_next.android.MainActivity
import top.imsyy.splayer_next.android.R

/**
 * 本机通知。
 *
 * 仅供内嵌 Node 服务在本机调用：后台收到一起听邀请时提醒用户，点击回到应用。
 */
object LocalNotifier {
  private const val CHANNEL_ID = "splayer_social"
  private const val NOTIFICATION_ID = 4101

  /**
   * 发送一条通知。
   * @param context - 应用上下文
   * @param title - 通知标题
   * @param body - 通知正文
   * @returns 是否已发送（缺少通知权限时为 false）
   */
  fun show(
    context: Context,
    title: String,
    body: String,
  ): Boolean {
    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      return false
    }
    val manager = context.getSystemService(NotificationManager::class.java) ?: return false
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "好友消息", NotificationManager.IMPORTANCE_DEFAULT),
    )
    val intent =
      Intent(context, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
    val pending =
      PendingIntent.getActivity(
        context,
        0,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    val notification =
      NotificationCompat
        .Builder(context, CHANNEL_ID)
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle(title)
        .setContentText(body)
        .setAutoCancel(true)
        .setContentIntent(pending)
        .build()
    NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, notification)
    return true
  }
}
