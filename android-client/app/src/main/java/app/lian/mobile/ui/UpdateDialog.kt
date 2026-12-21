package app.lian.mobile.ui

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import app.lian.mobile.BuildConfig
import app.lian.mobile.update.Updates
import app.lian.mobile.update.installer

/** 关于页显示本版本选定的来源，可在未配对和仅手动模式下检查。 */
@Composable
fun UpdateSettings(updates: Updates) {
    Panel {
        Heading("应用更新")
        Hint(if (BuildConfig.AUTO_UPDATE) "登录后自动检查，也可手动检查" else "仅手动检查")
        Text(updates.source.manifest.toString())
        if (updates.message.isNotBlank()) Hint(updates.message)
        OutlinedButton({ updates.checkNow(true) },enabled = !updates.checking && updates.offer == null) {
            Text(if (updates.checking) "正在检查…" else "检查应用更新")
        }
    }
}

/** 系统安装授权独立于服务器权限。只在用户确认下载并完成验证后才发起。 */
@Composable
fun UpdateDialog(updates: Updates, canPrompt: Boolean) {
    val context = LocalContext.current
    val install = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        updates.installationReturned("如已取消安装，可随时重新检查。")
    }
    val settings = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (!context.packageManager.canRequestPackageInstalls()) updates.installationReturned("未授权安装，仍可使用当前版本。")
    }
    val release = updates.offer ?: return
    if (!canPrompt) return
    val progress = updates.progress
    val ready = updates.ready
    AlertDialog(onDismissRequest = updates::later, title = { Text("发现新版本 " + release.name) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(10.dp)) {
                Text("当前版本 " + BuildConfig.VERSION_NAME + " · 发布于 " + release.date)
                Text(release.notes)
                Hint("安装包 %.1f MB".format(release.bytes / 1048576.0))
                if (progress != null) {
                    LinearProgressIndicator({progress/100f},Modifier.fillMaxWidth())
                    Hint(if (progress == 100) "正在核验安装包" else "正在下载 $progress%")
                }
                if (updates.message.isNotBlank()) Text(updates.message)
                if (ready != null) Hint("安装包已校验。由安卓系统确认安装，取消不会影响当前版本。")
            }
        }, confirmButton = {
            if (progress == null) TextButton({
                try {
                    when {
                        ready == null -> updates.download()
                        !context.packageManager.canRequestPackageInstalls() ->
                            settings.launch(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:" + context.packageName)))
                        else -> install.launch(installer(context, ready))
                    }
                } catch (_: Exception) { updates.installationReturned("系统无法打开安装界面，请重新检查。") }
            }) { Text(if (ready == null) "立即更新" else "安装更新") }
        }, dismissButton = {
            TextButton(updates::later) { Text(if (progress != null) "取消下载" else "稍后更新") }
        })
}
