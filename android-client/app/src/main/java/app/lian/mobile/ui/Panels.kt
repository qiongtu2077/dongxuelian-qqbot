package app.lian.mobile.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import app.lian.mobile.*
import app.lian.mobile.auth.displayPin
import app.lian.mobile.data.Snapshot

// --- 核心页面 --- //

// --- 服务器、主题与发行信息 --- //

/** 发行链接只取自构建信息，不由机器人服务器指定。 */
@Composable
fun ReleaseLink(label: String, url: String) {
    val context = LocalContext.current
    var unavailable by remember { mutableStateOf(false) }
    MenuRow(Icons.Outlined.Info, label, if (unavailable) "请复制网址到浏览器 · $url" else Uri.parse(url).host.orEmpty()) {
        try { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        catch (_: android.content.ActivityNotFoundException) { unavailable = true }
    }
}

/** 登录前后都可访问关于页面，显示当前发行包和服务器分别提供的版本。 */
@Composable
private fun About(model: BoardModel) {
    val context = LocalContext.current
    Panel {
        Portrait(68.dp)
        Text(context.applicationInfo.loadLabel(context.packageManager).toString(),
            style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Fact("应用版本", BuildConfig.VERSION_NAME)
        Fact("构建编号", BuildConfig.VERSION_CODE.toString())
        Fact("服务端版本", model.profile?.snapshot?.version?.takeIf { it.isNotEmpty() } ?: "暂不可用")
        Fact("构建时间", BuildConfig.BUILD_TIME)
    }
    val versionInfo = "莲莲控制台 " + BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")\n" +
        "构建 " + BuildConfig.BUILD_TIME + "\n服务端 " + (model.profile?.snapshot?.version?.takeIf { it.isNotBlank() } ?: "未知")
    OutlinedButton({ copyText(context,versionInfo) }) { Text("复制脱敏版本信息") }
    UpdateSettings(model.updates)
    MenuRow(Icons.Outlined.Info,"许可与第三方组件","原生") { model.navigate(Page.Licenses) }
    ReleaseLink("项目仓库", BuildConfig.REPOSITORY)
    if (BuildConfig.REPOSITORY != BuildConfig.ORIGINAL_REPO) ReleaseLink("原始项目", BuildConfig.ORIGINAL_REPO)
    ReleaseLink("更新日志", BuildConfig.UPDATES)
    ReleaseLink("问题反馈", BuildConfig.FEEDBACK)
}

/** 展示当前绑定、常用配置和本地主题入口。 */
@Composable
fun Settings(model: BoardModel) {
    when (model.page) {
        Page.About -> About(model)
        Page.Appearance -> Appearance.entries.forEach { mode ->
            MenuRow(if (model.appearance == mode) Icons.Outlined.CheckCircle else Icons.Outlined.Settings,
                mode.text, if (model.appearance == mode) "当前使用" else "") { model.chooseAppearance(mode) }
        }
        Page.Server -> model.profile?.connection?.let { saved ->
            Panel {
                Text(saved.target.name, fontWeight = FontWeight.Bold)
                Text(saved.target.origin)
                Hint("完整证书指纹 · SHA-256")
                Text(displayPin(saved.target.pin))
                Fact("设备编号", saved.deviceId.take(12))
                Fact("连接状态", if (saved.pending) "待恢复绑定" else if (model.online) "已连接" else "离线")
            }
            MenuRow(Icons.Outlined.Edit, "修改地址", "同一实例可改址，换证需重新核对") { model.navigate(Page.Address) }
            OutlinedButton(onClick = { model.prompt = Prompt.Unbind }, enabled = !model.busy && model.online,
                modifier = Modifier.fillMaxWidth()) { Text("解除本机绑定", color = MaterialTheme.colorScheme.error) }
            if (!model.online) TextButton(onClick = { model.prompt = Prompt.Clear }, enabled = !model.busy) {
                Text("仅清除本机资料")
            }
        }
        else -> MoreMenu(model)
    }
}

/** 管理员复核与高风险动作分成两步，密码不进入恢复状态或持久化。 */
@Composable
fun ActionPrompt(model: BoardModel, prompt: Prompt) {
    var password by remember(prompt) { mutableStateOf("") }
    val name = model.profile?.connection?.target?.name.orEmpty()
    val title = when (prompt) {
        Prompt.Unlock -> "管理员验证"
        Prompt.Unbind -> "解除本机绑定？"
        Prompt.Clear -> "仅清除本机资料？"
        Prompt.Command -> "确认执行操作？"
        Prompt.Revoke -> "撤销设备授权？"
        Prompt.Debug -> "切换调试日志？"
    }
    AlertDialog(onDismissRequest = model::dismissPrompt, properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        title = { Text(title) }, text = {
        when (prompt) {
            Prompt.Unlock -> OutlinedTextField(password, { password = it }, label = { Text("管理员密码") },
                singleLine = true, visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
            Prompt.Command -> Text("$name · " + (model.evidence?.optString("masked").orEmpty().ifBlank { "账号未知" }) +
                "\n" + model.confirmation + "\n操作将影响这台服务器的消息处理，断线后请查看回执。")
            Prompt.Revoke -> Text("撤销 $name 上的 " + model.confirmation + "，该设备将停止接收提醒并需要重新配对。")
            Prompt.Debug -> Text("更改服务器调试日志采集，可能增加磁盘占用。消息追踪开关保持不变。")
            Prompt.Unbind -> Text("将在「$name」撤销本机授权并删除本机连接资料，其他设备保持不变。")
            Prompt.Clear -> Text("这不会撤销服务器上的授权。请在受信控制台中单独撤销旧设备。")
        }
    }, confirmButton = {
        TextButton(enabled = prompt != Prompt.Unlock || password.isNotBlank(),
            onClick = { if (prompt == Prompt.Unlock) model.unlock(password) else model.acceptPrompt() }) {
            Text(if (prompt == Prompt.Unlock) "验证" else "确认")
        }
    }, dismissButton = { TextButton(onClick = model::dismissPrompt) { Text("取消") } })
}
