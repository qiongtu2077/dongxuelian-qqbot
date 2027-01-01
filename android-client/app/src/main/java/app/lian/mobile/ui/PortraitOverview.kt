package app.lian.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.lian.mobile.Appearance
import app.lian.mobile.BoardModel
import app.lian.mobile.data.Dashboard
import app.lian.mobile.data.Query
import app.lian.mobile.data.Section
import app.lian.mobile.data.label
import app.lian.mobile.data.rows
import org.json.JSONObject

// --- 账号和应用标识 --- //

/** 竖屏首页、欢迎页和关于页共用标识区。插画只在莲莲主题显示，其他主题使用本地头像。 */
@Composable
internal fun PortraitIdentity(
    label: String,
    title: String,
    subtitle: String?,
    welcome: Boolean = false,
    footer: (@Composable ColumnScope.() -> Unit)? = null
) {
    val blossom = LocalAppearance.current == Appearance.Lian
    val scheme = MaterialTheme.colorScheme
    val type = MaterialTheme.typography
    val windowHeight = LocalConfiguration.current.screenHeightDp.dp
    val wash = Brush.horizontalGradient(listOf(scheme.primaryContainer, scheme.surfaceContainerHigh))
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(23.dp), color = scheme.surface) {
        Column {
            BoxWithConstraints(Modifier.fillMaxWidth().background(wash), contentAlignment = Alignment.CenterStart) {
                // 欢迎页按窗口高度和内容栏宽共同限制主视觉，短屏、分屏和大字下仍让扫码入口靠前。
                val height = if (welcome) minOf(windowHeight * .25f, maxWidth * .54f).coerceIn(135.dp, 270.dp)
                    else if (blossom) 135.dp else 117.dp
                val large = welcome && maxWidth >= 430.dp && height >= 185.dp
                val avatar = if (welcome) minOf(height * .56f, maxWidth * .28f).coerceIn(66.dp, 144.dp) else 70.dp
                val inset = if (large) 30.dp else 20.dp
                if (blossom) {
                    BlossomArtwork(Modifier.matchParentSize())
                } else {
                    // 图形放在头像后方，窄屏仍把名称和账号留给正文区。
                    Box(Modifier.matchParentSize().clipToBounds().drawBehind {
                        val center = Offset(size.width - (inset + avatar / 2).toPx(), size.height / 2)
                        for (factor in listOf(1.30f, 1.76f, 2.32f)) {
                            drawCircle(scheme.primary.copy(alpha = .10f), avatar.toPx() * factor / 2, center,
                                style = Stroke(1.dp.toPx()))
                        }
                    })
                    Box(Modifier.align(Alignment.CenterEnd).padding(end = inset)) { Portrait(avatar) }
                }
                val width = if (blossom) Modifier.fillMaxWidth(.62f) else Modifier.fillMaxWidth().padding(end = avatar + inset + 5.dp)
                Column(width.heightIn(min = height)
                    .padding(start = if (large) 27.dp else 18.dp, end = 6.dp, top = 14.dp, bottom = 14.dp),
                    verticalArrangement = Arrangement.spacedBy(if (large) 9.dp else 4.dp, Alignment.CenterVertically)) {
                    Text(label, style = type.labelLarge, color = scheme.primary, fontWeight = FontWeight.Bold)
                    Text(title, style = if (large) type.headlineMedium else type.headlineSmall, color = scheme.onPrimaryContainer,
                        fontWeight = FontWeight.ExtraBold, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    if (!subtitle.isNullOrBlank()) {
                        Text(subtitle, style = if (large) type.bodyLarge else type.bodyMedium, fontWeight = FontWeight.Medium,
                            color = scheme.onPrimaryContainer)
                    }
                }
            }
            if (footer != null) footer()
        }
    }
}

/** 把在线证据收进同一张账号卡，未核实登录时不显示名称或号码。 */
@Composable
internal fun PortraitBot(
    model: BoardModel,
    status: String,
    uptime: String?,
    details: @Composable () -> Unit
) {
    val account = model.botStatus?.takeIf { model.online && it.onlineQq.isNotBlank() }
    val nickname = account?.onlineNickname?.takeIf { it.isNotBlank() }
    var expanded by remember { mutableStateOf(false) }
    PortraitIdentity(if (nickname == null) "机器人服务" else status, nickname ?: status, account?.onlineQq) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(when {
                !model.online -> "离线快照 · 禁止远程写入"
                uptime != null -> "已运行 $uptime"
                else -> model.profile?.snapshot?.protocol ?: "暂无运行快照"
            }, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            TextButton({ expanded = !expanded }, contentPadding = PaddingValues(horizontal = 8.dp)) {
                Text(if (expanded) "收起运行详情" else "运行详情", style = MaterialTheme.typography.labelLarge)
            }
        }
        if (expanded) Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 15.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            HorizontalDivider()
            details()
        }
    }
}

// --- 今日指标和待处理事项 --- //

/** 指标在常规窄屏成对显示，大字号下改用单列，整项可按同一快照下钻。 */
@Composable
private fun PortraitMetrics(today: JSONObject, onMetric: (String) -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val metrics = listOf("received" to "有效接收", "replied" to "确认回复", "failed" to "应答失败", "latency" to "平均耗时")
    val scale = LocalDensity.current.fontScale
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val count = if (maxWidth >= 214.dp * scale) 2 else 1
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            metrics.chunked(count).forEach { row ->
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { (key, label) ->
                        val value = if (key != "latency") today.label(key)
                            else if (today.isNull("averageMs")) "—" else today.label("averageMs") + " ms"
                        val tone = when {
                            key == "failed" && today.optLong("failed") > 0L -> scheme.error
                            key == "received" -> scheme.primary
                            else -> scheme.onSurface
                        }
                        Surface(onClick = { onMetric(key) }, modifier = Modifier.weight(1f).fillMaxHeight(),
                            color = scheme.surface, shape = RoundedCornerShape(17.dp)) {
                            Column(Modifier.padding(horizontal = 13.dp, vertical = 10.dp),
                                verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium,
                                        color = scheme.onSurfaceVariant)
                                    Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null,
                                        Modifier.size(16.dp), tint = scheme.outline)
                                }
                                Text(value, style = MaterialTheme.typography.titleLarge, color = tone,
                                    fontWeight = FontWeight.ExtraBold)
                            }
                        }
                    }
                }
            }
        }
    }
}

/** 先展示可操作的指标和异常，再列出解释及最近动态。没有业务消息时仍保留匿名计数。 */
@Composable
internal fun PortraitStats(model: BoardModel, board: Dashboard, day: String?, timeZone: String) {
    val info = board.today
    val today = info.getJSONObject("today")
    val focus = info.rows("focus").take(3)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Heading("今日概览")
        Text(if (day == null) "服务器时区未知" else "$timeZone · 按接收时间统计",
            Modifier.weight(1f), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.End)
    }
    if (info.getBoolean("incomplete")) Text("部分证据缺失，统计可能不完整",
        color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
    PortraitMetrics(today) { key ->
        model.search(Query(filters = mapOf("metric" to key, "range" to "today"), snapshot = info.getLong("now")))
    }
    if (focus.isNotEmpty()) {
        Heading("仍需处理")
        PortraitGroup {
            focus.forEach { row ->
                val hint = row.getString("stateLabel") + " · " + row.getInt("count") + " 次" +
                    if (row.getBoolean("known")) " · 已知悉" else ""
                PortraitRow(Icons.Outlined.Warning, row.getString("title"), hint) {
                    model.openIncident(row.getString("id"))
                }
            }
        }
    }
    if (today.getLong("received") == 0L) Hint("今天还没有可追踪的消息，已参与的会话收到消息后会在这里显示。")
    if (day == null) Hint("无法识别服务器时区，暂不显示未参与会话的计数。")
    else {
        val skipped = info.rows("daily").firstOrNull { it.getString("day") == day }?.getLong("anonymous") ?: 0L
        if (skipped > 0) Hint("未参与会话另有 $skipped 条消息，仅计数，不保存明细。")
    }
    Panel {
        for ((key, label) in listOf("lastReceivedAt" to "最近接收", "lastConfirmedAt" to "最近回复")) {
            Fact(label, if (info.isNull(key)) "暂无记录" else localTime(info.getLong(key)))
        }
        HorizontalDivider()
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Heading("最近动态") }
            if (board.recent.isNotEmpty()) TextButton(
                { model.search(Query(Section.Activity)) }, enabled = model.online && !model.busy,
                contentPadding = PaddingValues(horizontal = 4.dp)
            ) { Text("查看全部动态") }
        }
        if (board.recent.isEmpty()) Hint("今日暂无运行动态")
        board.recent.take(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
                Box(Modifier.padding(top = 7.dp).size(6.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
                Column(Modifier.weight(1f)) {
                    Text(row.getString("title"), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    Text(localTime(row.getLong("at")), style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}
