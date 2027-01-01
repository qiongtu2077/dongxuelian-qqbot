package app.lian.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.lian.mobile.BoardModel
import org.json.JSONObject

// --- 竖屏操作区的弹性排版 --- //

/** 不够并排时把动作移到内容下方，输入框和主按钮都保留完整的可操作宽度。 */
@Composable
internal fun PortraitActionLine(
    minWidth: Dp,
    content: @Composable (Modifier) -> Unit,
    action: @Composable (Modifier) -> Unit
) {
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        if (maxWidth < minWidth * scale) {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                content(Modifier.fillMaxWidth())
                action(Modifier.fillMaxWidth())
            }
        } else {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically) {
                content(Modifier.weight(1f))
                action(Modifier)
            }
        }
    }
}

/** 一组并列操作根据真实文字宽度换行，不强行压缩长按钮。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PortraitActions(content: @Composable () -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)) { content() }
}

/** 文字即状态含义，浅色标记用于将它和标题区分开。 */
@Composable
internal fun PortraitState(text: String, color: Color = MaterialTheme.colorScheme.primary) {
    Text(text, Modifier.background(color.copy(alpha = .10f), RoundedCornerShape(10.dp))
        .padding(horizontal = 9.dp, vertical = 5.dp),
        color = color, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
}

/** 用同一基线展示少量并列统计；不足时整格换行，不截断计数和单位。 */
@Composable
internal fun PortraitFacts(entries: List<Pair<String, String>>) {
    if (entries.isEmpty()) return
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val capacity = (maxWidth / (108.dp * scale)).toInt().coerceAtLeast(1)
        val columns = if (capacity in 2..3 && entries.size == 4) 2 else capacity.coerceAtMost(entries.size)
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            entries.chunked(columns).forEach { group ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    group.forEach { (label, value) ->
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodySmall)
                            Text(value, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        }
                    }
                    // 末行不足时保持各列左缘和上一行对齐。
                    repeat(columns - group.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

// --- 当前账号、回执与受管服务 --- //

/** 在所有写操作之前核对机器人。服务运行与已核实在线的账号分别呈现。 */
@Composable
internal fun PortraitControlAccount(model: BoardModel) {
    val bot = model.botStatus?.takeIf { model.online && it.onlineQq.isNotBlank() }
    val running = model.profile?.snapshot?.running
    val status = when (running) { true -> "服务运行中"; false -> "服务已停止"; null -> "服务状态未知" }
    val provider = when (model.controls?.optString("provider")) {
        "sl" -> "SnowLuma"
        "napcat" -> "NapCat"
        else -> null
    }
    Panel(MaterialTheme.colorScheme.primaryContainer) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Portrait(50.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(bot?.onlineNickname?.ifBlank { "账号在线" } ?: if (model.online) "账号未核对" else "离线快照",
                    style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                if (bot != null) Text(bot.onlineQq, style = MaterialTheme.typography.bodyMedium)
                Text(listOfNotNull(status, provider).joinToString("  ·  "),
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onPrimaryContainer)
            }
        }
    }
}

/** 成功回执默认显示一行摘要。执行中、失败和未知回执展开，保留编号和手动回查。 */
@Composable
internal fun PortraitReceipt(model: BoardModel, receipt: JSONObject?) {
    val id = receipt?.optString("id") ?: model.operationId
    val status = receipt?.optString("state")
    var expanded by remember(id, status) { mutableStateOf(status != "confirmed") }
    val label = when (status) {
        "confirmed" -> "已确认"
        "failed" -> "执行失败"
        "running" -> "执行中"
        else -> "待核对"
    }
    Surface(shape = boardShape(18.dp), modifier = Modifier.fillMaxWidth()) {
        Column {
            Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { expanded = !expanded }
                .heightIn(min = 58.dp).padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                Text("操作回执", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                PortraitState(label, if (status == "failed") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                Icon(if (expanded) Icons.Outlined.KeyboardArrowUp else Icons.Outlined.KeyboardArrowDown,
                    if (expanded) "收起操作回执" else "展开操作回执", tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (expanded) {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Hint("操作编号  ${id.take(12)}")
                    val steps = receipt?.optJSONArray("steps")
                    if (steps != null) repeat(steps.length()) { index ->
                        (steps.opt(index) as? String)?.let { Text("${index + 1}   $it", style = MaterialTheme.typography.bodyMedium) }
                    }
                    if (status == "unknown" || status == null) Hint("结果尚未确认，请先回查，避免重复操作。")
                    TextButton(model::refresh, enabled = model.online && !model.busy) { Text("重新查询结果") }
                }
            }
        }
    }
}

/** 危险动作分组排列，不受管的服务明确说明原因，停止和重启仍走统一确认。 */
@Composable
internal fun PortraitService(model: BoardModel, state: JSONObject, enabled: Boolean) {
    val managed = state.getBoolean("managed")
    val running = model.profile?.snapshot?.running
    Panel {
        Heading("机器人服务")
        if (!managed) {
            Hint("此服务器不支持远程启动、重启或停止机器人。")
            return@Panel
        }
        PortraitActions {
            for ((key, action) in listOf("start" to "启动", "restart" to "重启", "stop" to "停止")) {
                val available = when (key) { "start" -> running == false; "stop" -> running == true; else -> true }
                val tint = if (key == "stop") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
                OutlinedButton({ model.requestControl(key, action + "机器人服务") },
                    enabled = enabled && available, colors = ButtonDefaults.outlinedButtonColors(contentColor = tint),
                    contentPadding = PaddingValues(horizontal = 13.dp, vertical = 8.dp)) { Text(action + "机器人") }
            }
        }
    }
}
