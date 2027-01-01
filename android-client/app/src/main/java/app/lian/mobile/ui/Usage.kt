package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.lian.mobile.Appearance
import app.lian.mobile.BoardModel
import app.lian.mobile.data.UsagePeriod
import app.lian.mobile.data.UsagePoint
import app.lian.mobile.data.rows
import app.lian.mobile.data.usageTrend
import org.json.JSONObject
import java.util.Locale

// --- 筛选与汇总 --- //

/** 所有选项在一行等宽显示，窄屏和大字体下允许文字自然换行。 */
@Composable
private fun UsageChoices(labels: List<String>, selected: Int, enabled: Boolean, strong: Boolean = true, select: (Int) -> Unit) {
    if (LocalAppearance.current != Appearance.Endfield) {
        PortraitChoices(labels, selected, enabled, strong, select)
        return
    }
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).background(colors.surfaceVariant, boardShape(16.dp))
        .padding(3.dp).selectableGroup()) {
        labels.forEachIndexed { index, label ->
            val active = index == selected
            Box(Modifier.weight(1f).fillMaxHeight().clip(boardShape(13.dp))
                .background(if (active) colors.primary else colors.surfaceVariant)
                .selectable(active, enabled, Role.Tab) { select(index) }
                .padding(vertical = 10.dp), contentAlignment = Alignment.Center) {
                Text(label, color = if (active) colors.onPrimary else colors.onSurfaceVariant,
                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                    textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge)
            }
        }
    }
}

/** 长数字分组显示，保留完整精度。 */
private fun Long.display() = String.format(Locale.CHINA,"%,d",this)

/** 查询范围同时作用于所有汇总、趋势及归属明细。 */
@Composable
fun Usage(model: BoardModel) {
    val capabilities = listOf("text","vision","voice-asr","voice-tts")
    val enabled = model.online && !model.busy
    val station = LocalAppearance.current == Appearance.Endfield
    val data = model.usage
    val hasData = data != null && data.getJSONArray("days").length() != 0
    var detail by remember { mutableStateOf("trend") }
    AdaptiveSections(.44f, left = {
        if (station) Heading("能力与时间范围")
        UsageChoices(listOf("文字","识图","听写","语音"),capabilities.indexOf(model.capability),enabled) {
            model.selectUsage(capabilities[it])
        }
        UsageChoices(UsagePeriod.entries.map { it.label }, model.usagePeriod.ordinal, enabled, strong = false) {
            model.selectUsage(period=UsagePeriod.entries[it])
        }
        if (data != null && hasData) UsageSummary(data)
    }, right = {
        if (data == null) {
            if (!model.busy) Hint(if (model.online) "暂无用量数据，请刷新重试。" else "连接服务器后可查看用量。")
        } else if (!hasData) {
            val range = data.getJSONObject("range")
            Panel {
                Heading("此范围内暂无用量记录")
                Hint(if (model.usagePeriod == UsagePeriod.All) "此能力尚无可查询的日账。"
                    else "${range.getString("startDate")} 至 ${range.getString("endDate")} · 北京时间")
            }
        } else {
            val points = remember(data) { usageTrend(data) }
            val requests = data.getJSONObject("summary").getLong("requests")
            // 单日没有趋势图，自动展示归属，切回多日保留最后选择的维度。
            val choices = buildList {
                if (points.size > 1) add("trend" to "用量趋势")
                add("models" to "按模型")
                add("purposes" to "按业务")
            }
            val index = choices.indexOfFirst { it.first == detail }.coerceAtLeast(0)
            val labels = choices.map { it.second }
            if (station) StationOpsTabs(labels, index) { detail = choices[it].first }
            else PortraitChoices(labels, index, enabled = true, strong = false) { detail = choices[it].first }
            val selected = choices[index].first
            if (selected == "trend") UsageChart(points, data.getBoolean("readable"))
            else UsageBreakdown(data, requests, selected)
        }
    })
}

/** 在筛选项下方保留账本总计，查阅明细时无需滚回顶部核对范围。 */
@Composable
private fun UsageSummary(data: JSONObject) {
    val summary = data.getJSONObject("summary")
    val range = data.getJSONObject("range")
    val readable = data.getBoolean("readable")
    val requests = summary.getLong("requests")
    val start = range.getString("startDate")
    val end = range.getString("endDate")
    val station = LocalAppearance.current == Appearance.Endfield
    var expanded by remember { mutableStateOf(false) }
    Panel(MaterialTheme.colorScheme.primaryContainer) {
        Hint("$start 至 $end · 北京时间")
        Text(if (readable) summary.getLong("total").display() + " Token" else "Token 不可读",
            style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold,
            color = if (station) LocalContentColor.current else MaterialTheme.colorScheme.onPrimaryContainer)
        if (station) Text("调用 ${requests.display()} 次", fontWeight = FontWeight.SemiBold)
        else Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("调用 ${requests.display()} 次", Modifier.weight(1f), fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onPrimaryContainer)
            if (readable) TextButton({ expanded = !expanded }, contentPadding = PaddingValues(horizontal = 6.dp)) {
                Text(if (expanded) "收起明细" else "用量明细")
            }
        }
        if (readable && (station || expanded)) {
            HorizontalDivider()
            Fact("输入 / 输出",summary.getLong("input").display()+" / "+summary.getLong("output").display())
            Fact("缓存写入 / 读取",summary.getLong("cacheCreation").display()+" / "+summary.getLong("cacheRead").display())
        }
        val missing = summary.getLong("unreadableRequests")
        if (missing > 0) Hint("${missing.display()} 次调用没有返回 Token 数量，仅计入调用次数。")
    }
}

// --- 趋势与归属 --- //

/** 有调用但整段未返回 Token 数量时保留空值；空白日期和真实的零仍是 0。 */
internal fun usagePointValue(point: UsagePoint, tokens: Boolean): Long? = when {
    !tokens -> point.requests
    point.requests > 0L && point.readable == 0L -> null
    else -> point.tokens
}

/** 点击柱形查看对应日期。无用量的日期也占据一列，长区间明确标出聚合跨度。 */
@Composable
internal fun UsageChart(points: List<UsagePoint>, readable: Boolean) {
    val station = LocalAppearance.current == Appearance.Endfield
    var tokens by remember(points) { mutableStateOf(false) }
    var selected by remember(points) { mutableIntStateOf(points.lastIndex) }
    val values = remember(points, tokens) { points.map { usagePointValue(it, tokens) } }
    val peak = (values.filterNotNull().maxOrNull() ?: 0L).coerceAtLeast(1L)
    val accent = MaterialTheme.colorScheme.primary
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val point = points[selected]
    val span = points.first().let { it.end.toEpochDay() - it.start.toEpochDay() + 1 }
    Panel {
        Row(Modifier.fillMaxWidth(), horizontalArrangement=Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Heading(if (tokens) "Token 趋势" else "调用趋势") }
            if (readable) TextButton({ tokens = !tokens }) { Text(if (tokens) "看调用次数" else "看 Token") }
        }
        val detail = values[selected]?.let { it.display() + if (tokens) " Token" else " 次" } ?: "Token 不可读"
        val period = if (point.start == point.end) "${point.start}" else "${point.start} 至 ${point.end}"
        if (station) Text("$period  ·  $detail", color = accent, fontWeight = FontWeight.SemiBold)
        else Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            // 最多 30 个日期区间，窄屏柱形小于手指宽度时仍可逐列前后查看。
            IconButton({ selected = (selected - 1).coerceAtLeast(0) }, enabled = selected > 0) {
                Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "上一时间段", Modifier.rotate(180f))
            }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(period, style = MaterialTheme.typography.bodySmall, color = muted, textAlign = TextAlign.Center)
                Text(detail, style = MaterialTheme.typography.titleMedium, color = accent,
                    fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            }
            IconButton({ selected = (selected + 1).coerceAtMost(points.lastIndex) }, enabled = selected < points.lastIndex) {
                Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "下一时间段")
            }
        }
        Canvas(Modifier.fillMaxWidth().height(if (station) 82.dp else 92.dp)
            .semantics {
                val units = if (tokens) "Token" else "调用次数"
                contentDescription = "$units，每 $span 天一列，从早到晚 " + values.joinToString { it?.toString() ?: "不可读" }
            }
            .pointerInput(points) {
                detectTapGestures { selected = (it.x * points.size / size.width).toInt().coerceIn(points.indices) }
            }) {
            val step = size.width / values.size
            val width = minOf(step * 0.68f,28.dp.toPx())
            values.forEachIndexed { i, value ->
                val center = step * (i + .5f)
                val ink = if (i == selected) accent else muted
                // 交叉记号表示缺少数据，基线表示零，避免把缺失值画成有高度的柱子。
                when (value) {
                    null -> {
                        val arm = minOf(4.dp.toPx(), width / 2)
                        val x = Offset(center, size.height - arm - 2.dp.toPx())
                        val a = Offset(arm, arm)
                        val b = Offset(-arm, arm)
                        drawLine(ink, x - a, x + a, 1.5.dp.toPx())
                        drawLine(ink, x - b, x + b, 1.5.dp.toPx())
                    }
                    0L -> {
                        val y = size.height - 1.dp.toPx()
                        drawLine(ink, Offset(center - width / 2, y), Offset(center + width / 2, y), 2.dp.toPx())
                    }
                    else -> {
                        val h = maxOf(2.dp.toPx(), size.height * value.toFloat() / peak)
                        drawRoundRect(if (i == selected) accent else accent.copy(alpha = 0.36f),
                            Offset(center - width / 2, size.height - h), Size(width, h),
                            CornerRadius(if (station) 0f else 4.dp.toPx()))
                    }
                }
            }
        }
        if (values.contains(null)) Hint("× 表示 Token 不可读，横线表示零用量。")
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Hint(points.first().start.toString().takeLast(5))
            Box(Modifier.weight(1f).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
                Hint(if (span == 1L) "点按查看每日明细" else "每 $span 天一列")
            }
            Hint(points.last().end.toString().takeLast(5))
        }
    }
}

/** 按调用次数展示模型与业务归属。缺少归属的历史请求独立标注。 */
@Composable
private fun UsageBreakdown(data: JSONObject, requests: Long, selected: String) {
    val purposes=mapOf("chat" to "聊天","vision" to "识图","topic_switch" to "话题判断",
        "identity_judge" to "身份判定","retaliation_score" to "反击评分")
    if (!data.has(selected)) { Hint("此版本缺少该维度"); return }
    val rows = remember(data, selected) { data.rows(selected).sortedByDescending { it.getLong("requests") } }
    val missing = requests - rows.sumOf { it.getLong("requests") }
    if (missing > 0) Hint("${missing.display()} 次请求缺少归属")
    if (rows.isEmpty()) { Hint("暂无已归类数据"); return }
    val item: @Composable (JSONObject) -> Unit = { row ->
        val name = row.getString("key")
        Text(if (selected == "purposes") purposes[name] ?: name else name, fontWeight = FontWeight.Bold)
        val count = row.getLong("requests")
        val token = if (row.getLong("readableRequests") == 0L) "Token 不可读" else row.getLong("total").display() + " Token"
        Text("${count.display()} 次  ·  $token")
        if (requests > 0) LinearProgressIndicator({ count.toFloat() / requests }, Modifier.fillMaxWidth())
        val unreadable = row.getLong("unreadableRequests")
        if (unreadable > 0) Hint("${unreadable.display()} 次调用的 Token 数量不可读")
    }
    if (LocalAppearance.current == Appearance.Endfield) rows.forEach { row -> Panel { item(row) } }
    else Panel {
        rows.forEachIndexed { index, row ->
            if (index > 0) HorizontalDivider()
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) { item(row) }
        }
    }
}
