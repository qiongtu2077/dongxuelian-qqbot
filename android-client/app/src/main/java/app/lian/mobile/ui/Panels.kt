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

/** 头像卡只显示有证据的进程状态，账号登录状态单独说明。 */
@Composable
private fun BotCard(snapshot: Snapshot?, online: Boolean) {
    val title = when {
        snapshot == null -> "等待状态"
        !online -> "上次快照"
        snapshot.maintenance -> "维护中"
        snapshot.running -> "进程运行中"
        else -> "未确认运行"
    }
    Panel(MaterialTheme.colorScheme.primaryContainer) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Portrait(58.dp)
            Column(Modifier.weight(1f)) {
                Text("机器人服务", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text(title, style = MaterialTheme.typography.bodyMedium)
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.primary.copy(alpha = 0.15f))
        Fact("协议选择", snapshot?.protocol ?: "待获取")
        Fact("账号状态", "尚未确认")
        Fact("数据时间", snapshot?.let { localTime(it.at) } ?: "暂无快照")
    }
}

/** 通过原生导航直达已接入的功能，所有数值都来自当前实例。 */
@Composable
fun Overview(model: BoardModel) {
    BotCard(model.profile?.snapshot, model.online)
    Text("快捷操作", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
    MenuRow(Icons.Outlined.Build, "维护模式", "查看并管理机器人参与状态") { model.navigate(Page.Control) }
    MenuRow(Icons.AutoMirrored.Outlined.List, "消息追踪", "查看今日处理结果和时间线") { model.navigate(Page.Logs) }
    MenuRow(Icons.Outlined.DateRange, "资源监控", "服务器内存和任务队列") { model.navigate(Page.Resources) }
}

/** 服务状态与维护动作分开，断网、忙碌或没有回读数据时不可修改。 */
@Composable
fun Control(model: BoardModel) {
    val snapshot = model.profile?.snapshot
    BotCard(snapshot, model.online)
    Panel {
        Text("维护模式", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Hint("开启后，机器人暂时停止部分业务回复，保留状态查询。")
        Fact("当前设置", when (snapshot?.maintenance) { true -> "已开启"; false -> "已关闭"; null -> "未知" })
        FilledTonalButton(onClick = model::requestMaintenance, enabled = model.online && !model.busy && snapshot != null,
            modifier = Modifier.fillMaxWidth()) {
            Text(if (snapshot?.maintenance == true) "关闭维护模式" else "开启维护模式")
        }
    }
}

/** 显示控制台提供的内存总量与可用量，缺少采样时不推算使用率。 */
@Composable
fun Resources(model: BoardModel) {
    val data = model.resources
    if (data == null) {
        if (!model.busy) Hint("暂无资源概览，请恢复连接后刷新。")
        return
    }
    Panel {
        Text("服务器内存", style = MaterialTheme.typography.titleMedium)
        if (data.total != null && data.total > 0 && data.available != null && data.available in 0..data.total) {
            val fraction = 1f - data.available.toFloat() / data.total
            Text("${(fraction * 100).toInt()}%", style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
            LinearProgressIndicator(progress = { fraction }, modifier = Modifier.fillMaxWidth())
            Fact("可用内存", "${data.available} / ${data.total} MB")
        } else Hint("当前没有可靠的内存采样")
    }
    Panel {
        Fact("服务器策略", when (data.mode) { "small" -> "小内存"; "large" -> "大内存"; else -> "未确认" })
        Fact("等待任务", "${data.waiting} 项")
    }
}

/** 单条消息可下钻到服务端返回的处理事件，预览和原始内容不写入磁盘。 */
@Composable
fun Logs(model: BoardModel) {
    if (model.page == Page.Detail) {
        model.selected?.let { line ->
            Panel(MaterialTheme.colorScheme.primaryContainer) {
                Text(line.status, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text(line.reason)
                Text("${line.channel} · ${localTime(line.time)}")
            }
        }
        if (model.steps.isNotEmpty()) Panel {
            Text("处理过程", fontWeight = FontWeight.Bold)
            model.steps.forEach { step ->
                HorizontalDivider()
                Text(step.title, fontWeight = FontWeight.Medium)
                Hint(listOf(localTime(step.at), step.detail).filter(String::isNotBlank).joinToString("  ·  "))
            }
        }
    } else {
        model.traces?.let { page ->
            Hint("今日重点消息 · ${page.zone} · 最多 50 条")
            if (page.incomplete) Text("部分记录可能缺失", color = MaterialTheme.colorScheme.error)
            if (page.lines.isEmpty()) Panel { Text("今天还没有可展示的重点消息。"); Hint("请检查账号、参与设置和记录保留范围。") }
            page.lines.forEach { line ->
                Surface(onClick = { model.openTrace(line) }, shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(line.channel, fontWeight = FontWeight.Bold)
                        Hint(localTime(line.time))
                        Text(line.status, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)
                        Text(line.reason)
                    }
                }
            }
        }
    }
    if (model.online && !model.busy && model.traces == null) {
        Button(onClick = model::refresh) { Text("读取消息记录") }
    }
}

// --- 服务器、主题与发行信息 --- //

/** 发行链接只取自构建信息，不由机器人服务器指定。 */
@Composable
private fun ReleaseLink(label: String, url: String) {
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
        else -> {
            Text("连接与安全", style = MaterialTheme.typography.titleMedium)
            MenuRow(Icons.Outlined.Lock, "服务器连接", model.profile?.connection?.target?.name.orEmpty()) { model.navigate(Page.Server) }
            Text("应用设置", style = MaterialTheme.typography.titleMedium)
            MenuRow(Icons.Outlined.Settings, "外观与主题", model.appearance.text) { model.navigate(Page.Appearance) }
            MenuRow(Icons.Outlined.Info, "关于莲莲控制台", BuildConfig.VERSION_NAME) { model.navigate(Page.About) }
        }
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
        Prompt.Maintenance -> if (model.profile?.snapshot?.maintenance == true) "关闭维护模式？" else "开启维护模式？"
    }
    AlertDialog(onDismissRequest = model::dismissPrompt, properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        title = { Text(title) }, text = {
        when (prompt) {
            Prompt.Unlock -> OutlinedTextField(password, { password = it }, label = { Text("管理员密码") },
                singleLine = true, visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
            Prompt.Maintenance -> Text("将修改「$name」的维护设置，影响该服务器处理的新消息。")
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
