package app.lian.mobile.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.lian.mobile.BoardModel
import app.lian.mobile.R
import org.json.JSONObject

// --- 局部选项卡和可选记录 --- //

/** 只切换本页面的内容。标签随字体扩展，不占用全局导航的位置。 */
@Composable
internal fun StationOpsTabs(
    labels: List<String>,
    selected: Int,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onSelect: (Int) -> Unit
) {
    Row(modifier.selectableGroup().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        labels.forEachIndexed { index, title ->
            val active = selected == index
            val ink = if (active) amber else MaterialTheme.colorScheme.onSurfaceVariant
            Box(Modifier.selectable(active, enabled = enabled, role = Role.Tab) { onSelect(index) }
                .minimumInteractiveComponentSize().drawBehind {
                    if (active) {
                        drawRect(Brush.verticalGradient(listOf(Color.Transparent, amber.copy(.10f))))
                        val y = size.height - 1.5.dp.toPx()
                        drawLine(amber, Offset(0f, y), Offset(size.width, y), 3.dp.toPx())
                    }
                }.padding(horizontal = 12.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
                Text(title, color = ink, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            }
        }
    }
}

/** 记录按状态分出主次，已选项用亮底、黄边和选中语义共同标记。 */
@Composable
internal fun StationRecordRow(
    title: String,
    detail: String,
    selected: Boolean,
    enabled: Boolean,
    status: String = "",
    trailing: (@Composable () -> Unit)? = null,
    onClick: () -> Unit
) {
    val scheme = MaterialTheme.colorScheme
    val surface = if (selected) Color(0xFFE8EBE7) else scheme.surface
    val primary = if (selected) Color(0xFF171B1D) else scheme.onSurface
    val muted = if (selected) Color(0xFF485053) else scheme.onSurfaceVariant
    Row(Modifier.fillMaxWidth().clip(CutCornerShape(bottomEnd = 6.dp)).background(surface)
        .selectable(selected, enabled = enabled, role = Role.Button, onClick = onClick)
        .minimumInteractiveComponentSize().heightIn(min = 53.dp).drawBehind {
            if (selected) drawLine(amber, Offset.Zero, Offset(0f, size.height), 7.dp.toPx())
        }.padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, color = primary, style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(detail, color = muted, style = MaterialTheme.typography.bodySmall,
                maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (trailing != null) trailing()
        else if (status.isNotBlank()) {
            Text(status, color = if (selected) primary else amber, style = MaterialTheme.typography.labelMedium,
                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 94.dp))
        } else {
            Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = muted, modifier = Modifier.size(19.dp))
        }
    }
}

// --- 终端控制与运行证据 --- //

/** 运行中的进程不等于账号在线，名字和号码只取已核对的实际回执。 */
@Composable
private fun StationAccount(model: BoardModel) {
    val status = model.botStatus?.takeIf { model.online }
    val account = status?.takeIf { it.onlineQq.isNotBlank() }
    val snapshot = model.profile?.snapshot
    val evidence = status?.evidence
    val usable = LocalStationHeight.current
    val cover = (usable * .52f).coerceIn(102.dp, 215.dp)
    val information = (usable * .37f).coerceIn(102.dp, 155.dp)
    val online = when (evidence?.optString("account")) {
        "offline" -> "账号离线"
        "mismatch" -> "登录账号不匹配"
        else -> "账号未核对"
    }
    val adapter = when (evidence?.optString("adapter")) {
        "connected" -> "已连接"
        "connecting" -> "连接中"
        "offline" -> "已断开"
        else -> "未知"
    }
    Column(Modifier.fillMaxWidth().clip(CutCornerShape(topEnd = 10.dp))
        .background(MaterialTheme.colorScheme.surface)) {
        Box(Modifier.fillMaxWidth().heightIn(min = cover), contentAlignment = Alignment.BottomStart) {
            Image(painterResource(R.drawable.lian_cover), null, Modifier.matchParentSize(),
                contentScale = ContentScale.Crop, alignment = BiasAlignment(0f, -.65f))
            Box(Modifier.matchParentSize().background(Brush.horizontalGradient(
                listOf(Color(0x64101219), Color.Transparent))))
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(
                listOf(Color.Transparent, Color(0x390D1117), Color(0xF5111417)))))
            Column(Modifier.fillMaxWidth().padding(13.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(account?.onlineNickname?.ifBlank { "账号在线" } ?: online, color = Color.White,
                    fontWeight = FontWeight.Black, style = MaterialTheme.typography.titleLarge,
                    maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (account != null) Text("QQ  ${account.onlineQq}", color = Color.White,
                    style = MaterialTheme.typography.labelLarge)
            }
        }
        Column(Modifier.fillMaxWidth().heightIn(min = information).padding(12.dp),
            verticalArrangement = Arrangement.SpaceBetween) {
            Fact("机器人服务", when (snapshot?.running) { true -> "运行中"; false -> "未运行"; null -> "未知" })
            Fact("当前协议", snapshot?.protocol ?: "未知")
            Fact("协议状态", adapter)
            val uptime = (evidence?.opt("uptimeMs") as? Number)?.toLong()
            if (uptime != null && uptime >= 0) {
                val minutes = uptime / 60_000
                Fact("已运行", "${minutes / 60} 小时 ${minutes % 60} 分钟")
            }
        }
    }
}

/** 受管服务操作横向排列，停机保留警示色，所有写操作仍需提交前确认。 */
@Composable
private fun StationService(model: BoardModel, state: JSONObject, enabled: Boolean, rate: MutableState<String>) {
    val managed = state.getBoolean("managed")
    val snapshot = model.profile?.snapshot
    val maintenance = snapshot?.maintenance
    val label = if (maintenance == true) "关闭维护模式" else "开启维护模式"
    val usable = LocalStationHeight.current
    val space = ((usable - 288.dp) * .08f).coerceIn(0.dp, 11.dp)
    if (usable >= 332.dp) Heading("机器人服务")
    if (!managed) Hint("此服务器不支持受管服务操作")
    Row(Modifier.fillMaxWidth().padding(vertical = space), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((key, text) in listOf("start" to "启动", "restart" to "重启", "stop" to "停止")) {
            val fg = if (key == "stop") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
            OutlinedButton({ model.requestControl(key, text + "机器人服务") }, Modifier.weight(1f),
                enabled = enabled && managed && (key != "start" || snapshot?.running == false) &&
                    (key != "stop" || snapshot?.running == true),
                shape = boardShape(3.dp), contentPadding = PaddingValues(6.dp),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = fg)) {
                Text(text + "机器人", style = MaterialTheme.typography.labelLarge)
            }
        }
    }
    HorizontalDivider()
    Row(Modifier.fillMaxWidth().padding(vertical = space), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(Modifier.weight(1f)) {
            Heading("维护模式")
            Hint("开启后暂停部分业务回复，保留状态查询。")
        }
        FilledTonalButton({ model.requestControl("maintenance", label, maintenance != true) },
            enabled = enabled && maintenance != null, shape = boardShape(3.dp),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) { Text(label) }
    }
    HorizontalDivider()
    Column(Modifier.fillMaxWidth().padding(vertical = space)) {
        ReplyRate(model, state.get("maxPerMinute").toString(), enabled, rate)
    }
}

/** 账号与回执固定在同侧，另一侧仅排列当前任务需要的控制项。 */
@Composable
internal fun StationControl(model: BoardModel) {
    val state = model.controls
    val enabled = model.online && !model.busy && model.operationId.isEmpty()
    var tab by remember { mutableIntStateOf(0) }
    // 协议页签切换或常规轮询不能清空尚未提交的输入，服务端实际值改变才重新同步。
    val current = state?.get("maxPerMinute")?.toString()
    val rate = remember(current) { mutableStateOf(current.orEmpty()) }
    StationColumns(.35f, detailKey = tab, left = {
        StationAccount(model)
        Receipt(model)
    }, right = {
        Panel {
            StationOpsTabs(listOf("服务控制", "协议与账号"), tab) { tab = it }
            if (state == null) {
                Hint(if (model.busy) "正在加载控制项…" else "控制项暂不可用")
                if (model.online && !model.busy) OutlinedButton(model::refresh) { Text("重新加载控制项") }
            } else if (tab == 0) StationService(model, state, enabled, rate)
            else ProtocolControls(model, state, enabled)
        }
    })
}
