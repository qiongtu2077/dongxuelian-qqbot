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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import app.lian.mobile.BuildConfig
import app.lian.mobile.update.Updates
import app.lian.mobile.update.Release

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

// --- 系统安装授权与更新确认 --- //

/** 从设置返回时重新读取实际权限，不以系统页面的返回码决定是否下载。 */
@Composable
fun UpdateDialog(updates: Updates, canPrompt: Boolean) {
    val context = LocalContext.current
    val install = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        updates.installationReturned("如已取消安装，可随时重新检查。")
    }
    val release = updates.offer ?: return
    if (!canPrompt) return
    var allowed by remember(release) { mutableStateOf(context.packageManager.canRequestPackageInstalls()) }
    var error by remember(release) { mutableStateOf("") }
    var foreground by remember { mutableStateOf(false) }
    LifecycleResumeEffect(release) {
        foreground = true
        allowed = context.packageManager.canRequestPackageInstalls()
        if (allowed) error = ""
        onPauseOrDispose { foreground = false }
    }
    val ready = updates.ready
    // 下载完成只提交一次，应用退到后台时等待回到前台再交给系统。
    LaunchedEffect(foreground, updates.installRequested, updates.confirmation) {
        if (foreground) {
            if (updates.installRequested && allowed) updates.install { install.launch(it) }
            if (updates.confirmation != null) updates.confirmInstall { context.startActivity(it) }
        }
    }
    UpdatePrompt(release, allowed, updates.progress, ready != null, error.ifBlank { updates.message },
        installing = updates.installing,
        onSettings = {
            try {
                context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package",context.packageName,null)))
            } catch (_: android.content.ActivityNotFoundException) {
                error = "请在系统设置中搜索「安装未知应用」，选择当前应用并允许安装。"
            } catch (_: SecurityException) {
                error = "系统限制了安装权限，请检查这台设备的安全设置。"
            }
        },
        onConfirm = {
            // 在用户点击时再次核对，避免权限已撤回时下载或启动安装。
            allowed = context.packageManager.canRequestPackageInstalls()
            if (allowed) {
                error = ""
                if (ready == null) updates.download() else updates.install { install.launch(it) }
            }
        }, onDismiss = updates::later)
}

/** 确认、下载进度、校验与安装共用一个持续可见的对话框。 */
@Composable
internal fun UpdatePrompt(
    release: Release, allowed: Boolean, progress: Int?, ready: Boolean, message: String,
    installing: Boolean = false, onSettings: () -> Unit, onConfirm: () -> Unit, onDismiss: () -> Unit
) {
    AlertDialog(onDismissRequest = { if (!installing) onDismiss() }, title = { Text("发现新版本 " + release.name) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(10.dp)) {
                Text("当前版本 " + BuildConfig.VERSION_NAME + " · 发布于 " + release.date)
                Text(release.notes)
                Hint("安装包 %.1f MB".format(release.bytes / 1_000_000.0))
                if (installing) {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                    Hint("正在安装，如系统要求确认，请按提示操作。")
                } else if (progress != null) {
                    LinearProgressIndicator({progress/100f},Modifier.fillMaxWidth())
                    Hint(if (progress == 100) "正在核验安装包" else "正在下载 $progress%")
                } else if (!allowed) {
                    Text("请在系统设置中开启「允许来自此来源的应用」，然后返回这里。")
                    Hint(if (ready) "安装包已校验，无需重新下载。" else "只有点「下载并安装」才会开始下载。")
                } else if (ready) Hint("安装包已校验，无需重新下载。")
                else Hint("校验通过后会尝试直接安装，部分系统仍需确认。")
                if (message.isNotBlank()) Text(message)
            }
        }, confirmButton = {
            if (progress == null && !installing) Button(onClick = if (allowed) onConfirm else onSettings) {
                Text(when {
                    !allowed -> "去开启权限"
                    ready -> "安装更新"
                    else -> "下载并安装"
                })
            }
        }, dismissButton = {
            if (!installing) TextButton(onDismiss) { Text(if (progress != null) "取消下载" else "稍后更新") }
        })
}
