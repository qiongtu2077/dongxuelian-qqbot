package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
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
private fun UsageChoices(labels: List<String>, selected: Int, enabled: Boolean, select: (Int) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().background(colors.surfaceVariant,RoundedCornerShape(16.dp))
        .padding(3.dp).selectableGroup()) {
        labels.forEachIndexed { index, label ->
            val active = index == selected
            Text(label,modifier=Modifier.weight(1f).clip(RoundedCornerShape(13.dp))
                .background(if (active) colors.primary else colors.surfaceVariant)
                .selectable(active,enabled,Role.Tab) { select(index) }.padding(vertical=12.dp),
                color=if (active) colors.onPrimary else colors.onSurfaceVariant,
                fontWeight=if (active) FontWeight.Bold else FontWeight.Medium,
                textAlign=TextAlign.Center,style=MaterialTheme.typography.labelLarge)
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
    UsageChoices(listOf("文字","识图","听写","语音"),capabilities.indexOf(model.capability),enabled) {
        model.selectUsage(capabilities[it])
    }
    UsageChoices(UsagePeriod.entries.map { it.label },model.usagePeriod.ordinal,enabled) {
        model.selectUsage(period=UsagePeriod.entries[it])
    }
    val data = model.usage ?: return
    val summary = data.getJSONObject("summary")
    val range = data.getJSONObject("range")
    val readable = data.getBoolean("readable")
    val requests = summary.getLong("requests")
    val start = range.getString("startDate")
    val end = range.getString("endDate")
    val empty = data.getJSONArray("days").length() == 0
    if (empty) {
        Panel {
            Heading("此范围内暂无用量记录")
            Hint(if (model.usagePeriod == UsagePeriod.All) "此能力尚无可查询的日账。" else "$start 至 $end · 北京时间")
        }
        return
    }
    Panel(MaterialTheme.colorScheme.primaryContainer) {
        Hint("$start 至 $end · 北京时间")
        Text(if (readable) summary.getLong("total").display() + " Token" else "Token 不可读",
            style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)
        Text("调用 ${requests.display()} 次",fontWeight=FontWeight.SemiBold)
        if (readable) {
            HorizontalDivider()
            Fact("输入 / 输出",summary.getLong("input").display()+" / "+summary.getLong("output").display())
            Fact("缓存写入 / 读取",summary.getLong("cacheCreation").display()+" / "+summary.getLong("cacheRead").display())
        }
        val missing = summary.getLong("unreadableRequests")
        if (missing > 0) Hint("${missing.display()} 次调用没有返回 Token 数量，仅计入调用次数。")
    }
    val points = remember(data) { usageTrend(data) }
    if (points.size > 1) UsageChart(points,readable)
    UsageBreakdown(data,requests)
}

// --- 趋势与归属 --- //

/** 点击柱形查看对应日期。无用量的日期也占据一列，长区间明确标出聚合跨度。 */
@Composable
private fun UsageChart(points: List<UsagePoint>, readable: Boolean) {
    var tokens by remember(points) { mutableStateOf(false) }
    var selected by remember(points) { mutableIntStateOf(points.lastIndex) }
    val values = points.map { if (tokens) it.tokens else it.requests }
    val peak = values.max().coerceAtLeast(1)
    val accent = MaterialTheme.colorScheme.primary
    val point = points[selected]
    val span = points.first().let { it.end.toEpochDay() - it.start.toEpochDay() + 1 }
    Panel {
        Row(Modifier.fillMaxWidth(), horizontalArrangement=Arrangement.SpaceBetween) {
            Heading(if (tokens) "Token 趋势" else "调用趋势")
            if (readable) TextButton({ tokens = !tokens }) { Text(if (tokens) "看调用次数" else "看 Token") }
        }
        val detail = if (tokens && point.readable == 0L && point.requests > 0) "不可读"
            else values[selected].display() + if (tokens) " Token" else " 次"
        Text((if (span == 1L) "${point.start}" else "${point.start} 至 ${point.end}")+"  ·  $detail",
            color=accent,fontWeight=FontWeight.SemiBold)
        Canvas(Modifier.fillMaxWidth().height(104.dp)
            .semantics { contentDescription = "每 $span 天一列，从早到晚 " + values.joinToString() }
            .pointerInput(points) {
                detectTapGestures { selected = (it.x * points.size / size.width).toInt().coerceIn(points.indices) }
            }) {
            val step = size.width / values.size
            val width = minOf(step * 0.68f,28.dp.toPx())
            values.forEachIndexed { i, value ->
                val h = maxOf(2.dp.toPx(),size.height * value.toFloat() / peak)
                drawRoundRect(if (i == selected) accent else accent.copy(alpha=0.36f),
                    Offset(step * (i + 0.5f) - width / 2,size.height - h),Size(width,h),CornerRadius(4.dp.toPx()))
            }
        }
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
            Hint(points.first().start.toString().takeLast(5))
            Hint(if (span == 1L) "点按查看每日明细" else "每 $span 天一列")
            Hint(points.last().end.toString().takeLast(5))
        }
    }
}

/** 按调用次数展示模型与业务归属。缺少归属的历史请求独立标注。 */
@Composable
private fun UsageBreakdown(data: JSONObject, requests: Long) {
    val purposes=mapOf("chat" to "聊天","vision" to "识图","topic_switch" to "话题判断",
        "identity_judge" to "身份判定","retaliation_score" to "反击评分")
    for ((key,title) in mapOf("models" to "按模型","purposes" to "按业务")) {
        Heading(title)
        if(!data.has(key)) {Hint("此版本缺少该维度");continue}
        val rows=data.rows(key)
        val missing=requests-rows.sumOf { it.getLong("requests") }
        if (missing>0) Hint("${missing.display()} 次请求缺少归属")
        if (rows.isEmpty()) Hint("暂无已归类数据")
        rows.sortedByDescending { it.getLong("requests") }.forEach { row ->
            Panel {
                val name=row.getString("key")
                Text(if(key=="purposes") purposes[name] ?: name else name,fontWeight=FontWeight.Bold)
                val count = row.getLong("requests")
                val token = if (row.getLong("readableRequests")==0L) "Token 不可读" else row.getLong("total").display()+" Token"
                Text("${count.display()} 次  ·  $token")
                if (requests > 0) LinearProgressIndicator({ count.toFloat()/requests },Modifier.fillMaxWidth())
                val unreadable = row.getLong("unreadableRequests")
                if (unreadable > 0) Hint("${unreadable.display()} 次调用的 Token 数量不可读")
            }
        }
    }
}
