package app.lian.mobile.update

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** 仅在用户确认、下载并核验通过后创建本应用的更新会话。 */
@RequiresApi(Build.VERSION_CODES.S)
internal suspend fun installSelfUpdate(context: Context, apk: File, confirm: (Intent) -> Unit): String {
    val manager = context.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
        setAppPackageName(context.packageName)
        setSize(apk.length())
        setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
    }
    val action = context.packageName + ".UPDATE." + UUID.randomUUID()
    val results = Channel<Intent>(Channel.UNLIMITED)
    val receiver = object : BroadcastReceiver() {
        /** 只处理本次提交的系统回执，不接收外部应用发起的安装。 */
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == action) results.trySend(intent)
        }
    }
    // 系统需要填写状态和确认界面，因此回执可变，目标固定为本应用。
    val callback = PendingIntent.getBroadcast(context,0,Intent(action).setPackage(context.packageName),
        PendingIntent.FLAG_MUTABLE)
    ContextCompat.registerReceiver(context,receiver,IntentFilter(action),ContextCompat.RECEIVER_NOT_EXPORTED)
    try {
        val id = withContext(Dispatchers.IO) {
            val sessionId = manager.createSession(params)
            try {
                manager.openSession(sessionId).use { session ->
                    session.openWrite("base.apk",0,apk.length()).use { output ->
                        apk.inputStream().use { it.copyTo(output) }
                        session.fsync(output)
                    }
                    session.commit(callback.intentSender)
                }
            } catch (error: Exception) {
                runCatching { manager.abandonSession(sessionId) }
                throw error
            }
            sessionId
        }
        // 部分系统仍要求用户确认，沿用原会话继续，避免再次提交同一个包。
        while (true) {
            val result = withTimeoutOrNull(300_000) { results.receive() }
                ?: return "未收到安装结果，请检查应用版本。"
            if (result.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-1) != id) continue
            when (result.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                PackageInstaller.STATUS_PENDING_USER_ACTION ->
                    confirm(checkNotNull(IntentCompat.getParcelableExtra(result,Intent.EXTRA_INTENT,Intent::class.java)))
                PackageInstaller.STATUS_SUCCESS -> return "更新已安装，请重新打开应用。"
                PackageInstaller.STATUS_FAILURE_ABORTED -> return "已取消安装，可稍后重试。"
                PackageInstaller.STATUS_FAILURE_STORAGE -> return "存储空间不足，请清理后重试。"
                else -> return "系统未完成安装，请检查安装权限后重试。"
            }
        }
    } finally {
        callback.cancel()
        context.unregisterReceiver(receiver)
        results.close()
    }
}
