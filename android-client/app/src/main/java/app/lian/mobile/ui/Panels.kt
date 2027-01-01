package app.lian.mobile.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import app.lian.mobile.*

// --- 服务器、主题与发行信息 --- //

/** 发行链接只取自构建信息，不由机器人服务器指定。 */
@Composable
fun ReleaseLink(label: String, url: String) {
    val context = LocalContext.current
    var unavailable by remember(url) { mutableStateOf(false) }
    val open = {
        try { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        catch (_: android.content.ActivityNotFoundException) { unavailable = true }
    }
    val station = LocalAppearance.current == Appearance.Endfield
    val host = Uri.parse(url).host.orEmpty()
    if (station) MenuRow(Icons.Outlined.Info, label, host, open)
    else PortraitRow(Icons.Outlined.Info, label, host, open)
    if (unavailable) {
        val instructions: @Composable () -> Unit = {
            Hint("当前设备没有可打开此链接的浏览器，可复制网址后访问。")
            SelectionContainer { Text(url, style = MaterialTheme.typography.bodyMedium) }
            OutlinedButton({ copyText(context, url, "已复制网址") }) { Text("复制网址") }
        }
        if (station) Panel { instructions() } else Column(Modifier.fillMaxWidth().padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) { instructions() }
    }
}

/** 登录前后都可访问关于页面，显示当前发行包和服务器分别提供的版本。 */
@Composable
private fun About(model: BoardModel) {
    val context = LocalContext.current
    val name = context.applicationInfo.loadLabel(context.packageManager).toString()
    val station = LocalAppearance.current == Appearance.Endfield
    val versionInfo = "莲莲控制台 " + BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")\n" +
        "构建 " + BuildConfig.BUILD_TIME + "\n服务端 " + (model.profile?.snapshot?.version?.takeIf { it.isNotBlank() } ?: "未知")
    val releaseLinks: @Composable () -> Unit = {
        ReleaseLink("项目仓库", BuildConfig.REPOSITORY)
        if (BuildConfig.REPOSITORY != BuildConfig.ORIGINAL_REPO) ReleaseLink("原始项目", BuildConfig.ORIGINAL_REPO)
        ReleaseLink("更新日志", BuildConfig.UPDATES)
        ReleaseLink("问题反馈", BuildConfig.FEEDBACK)
    }
    val facts: @Composable () -> Unit = {
        Fact("构建编号", BuildConfig.VERSION_CODE.toString())
        Fact("服务端版本", model.profile?.snapshot?.version?.takeIf { it.isNotEmpty() } ?: "暂不可用")
        Fact("构建时间", BuildConfig.BUILD_TIME)
    }
    if (!station) {
        PortraitIdentity("LIANBOARD", name, BuildConfig.VERSION_NAME)
        UpdateSettings(model.updates)
        Panel {
            Heading("版本信息")
            facts()
            OutlinedButton({ copyText(context, versionInfo) }, Modifier.fillMaxWidth()) { Text("复制脱敏版本信息") }
        }
        Heading("项目与支持")
        PortraitGroup {
            PortraitRow(Icons.Outlined.Info, "许可与第三方组件") { model.navigate(Page.Licenses) }
            releaseLinks()
        }
        return
    }
    AdaptiveSections(.45f, left = {
        StationProductBanner(name)
        Panel { facts() }
        OutlinedButton({ copyText(context, versionInfo) }, Modifier.fillMaxWidth()) {
            Text("复制脱敏版本信息")
        }
    }, right = {
        UpdateSettings(model.updates)
        MenuRow(Icons.Outlined.Info, "许可与第三方组件") { model.navigate(Page.Licenses) }
        releaseLinks()
    })
}

/** 展示当前绑定、常用配置和本地主题入口。 */
@Composable
fun Settings(model: BoardModel) {
    when (model.page) {
        Page.About -> About(model)
        Page.Appearance -> AppearancePicker(model)
        Page.Server -> ServerSettings(model)
        else -> MoreMenu(model)
    }
}

/** 将绑定身份和修改操作分栏，指纹始终完整显示，解绑和离线清除仍需单独确认。 */
@Composable
private fun ServerSettings(model: BoardModel) {
    val saved = model.profile?.connection ?: return
    val station = LocalAppearance.current == Appearance.Endfield
    val state = if (saved.pending) "待恢复绑定" else if (model.online) "已连接" else "离线"
    val actions: @Composable () -> Unit = {
        Hint(if (model.online) "解除绑定会撤销本机授权，其他设备不受影响。" else "离线清除仅删除本机资料，仍需在服务器撤销授权。")
        OutlinedButton(onClick = { model.prompt = Prompt.Unbind }, enabled = !model.busy && model.online,
            modifier = Modifier.fillMaxWidth()) { Text("解除本机绑定", color = MaterialTheme.colorScheme.error) }
        if (!model.online) TextButton(onClick = { model.prompt = Prompt.Clear }, enabled = !model.busy) {
            Text("仅清除本机资料")
        }
    }
    if (!station) {
        Panel {
            Heading(saved.target.name)
            Text(saved.target.origin, color = MaterialTheme.colorScheme.primary)
            HorizontalDivider()
            Fact("连接状态", state)
            Fact("设备编号", saved.deviceId.take(12))
        }
        PortraitGroup {
            PortraitRow(Icons.Outlined.Edit, "修改地址", "同一实例可改址，换证需重新核对") { model.navigate(Page.Address) }
        }
        Panel {
            Heading("完整证书指纹 · SHA-256")
            CertificateFingerprint(saved.target.pin)
        }
        Panel {
            Heading("本机授权")
            actions()
        }
        return
    }
    AdaptiveSections(.51f, left = {
        Panel {
            Heading(saved.target.name)
            Text(saved.target.origin)
            Hint("完整证书指纹 · SHA-256")
            CertificateFingerprint(saved.target.pin)
            HorizontalDivider()
            Fact("设备编号", saved.deviceId.take(12))
            Fact("连接状态", state)
        }
    }, right = {
        Heading("连接管理")
        MenuRow(Icons.Outlined.Edit, "修改地址", "同一实例可改址，换证需重新核对") { model.navigate(Page.Address) }
        HorizontalDivider()
        actions()
    })
}

// --- 操作确认 --- //

/** 首行明确本次动作，目标服务器和已核对账号随后显示，避免长名称掩盖操作。 */
internal fun commandConfirmation(action: String, server: String, qq: String): String {
    val account = if (qq.isBlank()) "" else " · $qq"
    return "$action\n$server$account\n操作将影响这台服务器的消息处理，断线后请查看回执。"
}

/** 使用已配对的设备身份，提交操作前明确展示影响范围。 */
@Composable
fun ActionPrompt(model: BoardModel, prompt: Prompt) {
    val name = model.profile?.connection?.target?.name.orEmpty()
    val title = when (prompt) {
        Prompt.Unbind -> "解除本机绑定？"
        Prompt.Clear -> "仅清除本机资料？"
        Prompt.Command -> "确认执行操作？"
        Prompt.Revoke -> "撤销设备授权？"
        Prompt.Debug -> "切换调试日志？"
    }
    val message = when (prompt) {
        Prompt.Command -> commandConfirmation(model.confirmation, name, model.botStatus?.onlineQq.orEmpty())
        Prompt.Revoke -> "撤销设备授权 · ${model.confirmation}\n服务器 · $name\n该设备将停止接收提醒并需要重新配对。"
        Prompt.Debug -> "更改服务器调试日志采集，可能增加磁盘占用。消息追踪开关保持不变。"
        Prompt.Unbind -> "将在「$name」撤销本机授权并删除本机连接资料，其他设备保持不变。"
        Prompt.Clear -> "这不会撤销服务器上的授权。请在受信控制台中单独撤销旧设备。"
    }
    if (LocalAppearance.current == Appearance.Endfield) {
        StationConfirmDialog(title, message, model::dismissPrompt, model::acceptPrompt)
        return
    }
    val destructive = prompt == Prompt.Unbind || prompt == Prompt.Clear || prompt == Prompt.Revoke
    val scheme = MaterialTheme.colorScheme
    val accent = if (destructive) scheme.error else scheme.primary
    AlertDialog(onDismissRequest = model::dismissPrompt, properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        icon = { Icon(if (destructive) Icons.Outlined.Warning else Icons.Outlined.Lock, null, tint = accent) },
        title = { Text(title, fontWeight = FontWeight.Bold) }, text = {
            // 保留一份完整可读的目标和影响说明，长设备名只滚动正文，确认与取消始终可达。
            val description = buildAnnotatedString {
                append(message)
                if (prompt == Prompt.Command || prompt == Prompt.Revoke) {
                    addStyle(SpanStyle(color = accent, fontWeight = FontWeight.Bold), 0, message.substringBefore('\n').length)
                }
            }
            Text(description, Modifier.verticalScroll(rememberScrollState()))
        }, confirmButton = {
            Button(onClick = model::acceptPrompt, colors = ButtonDefaults.buttonColors(containerColor = accent,
                contentColor = if (destructive) scheme.onError else scheme.onPrimary)) { Text("确认") }
        }, dismissButton = { TextButton(onClick = model::dismissPrompt) { Text("取消") } })
}
