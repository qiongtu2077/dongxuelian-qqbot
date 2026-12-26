package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.lian.mobile.data.ResourceSummary
import java.util.Locale

// --- 主机采样 --- //

internal data class GaugeReading(val label: String, val percent: Double?, val detail: String)

/** 小容量保留 MB，较大的容量使用与服务端相同的 1024 进制换算。 */
private fun capacity(mb: Long): String = if (mb < 1024) "$mb MB"
    else String.format(Locale.ROOT, "%.2f GB", mb / 1024.0)

/** 内存的两个圆环来自同一份采样。磁盘保留空间不属于普通用户可用空间，直接使用系统上报的占比。 */
internal fun gaugeReadings(resource: ResourceSummary): List<GaugeReading> {
    val total = resource.total
    val available = resource.available
    val memory = if (total != null && total > 0 && available != null && available in 0..total) {
        val used = total - available
        val totalLabel = capacity(total)
        GaugeReading("已用内存", used * 100.0 / total, "${capacity(used)} / $totalLabel") to
            GaugeReading("可用内存", available * 100.0 / total, "${capacity(available)} / $totalLabel")
    } else {
        GaugeReading("已用内存", null, "暂无采样") to GaugeReading("可用内存", null, "暂无采样")
    }
    val cpu = resource.data.optJSONObject("cpu")
    val load = cpu?.optDouble("percent")?.takeIf { it in 0.0..100.0 }
    val sample = cpu?.optLong("sampledAt")?.takeIf { it > 0 }
    val disk = resource.data.optJSONObject("disk")?.optJSONObject("filesystem")
    val usage = disk?.optDouble("usedPercent")?.takeIf { it in 0.0..100.0 }
    val space = disk?.optLong("availableMb", -1)?.takeIf { it >= 0 }
    return listOf(
        memory.first,
        GaugeReading("处理器占比", load, when {
            load == null -> "等待采样"
            sample != null -> localTime(sample).substringAfter(' ') + " 采样"
            else -> "CPU 使用率"
        }),
        memory.second,
        GaugeReading("磁盘使用", usage, if (space != null) "可用 " + capacity(space) else "暂无可用空间数据")
    )
}

// --- 环形仪表 --- //

/** 手机默认两列，横屏展示四列，过窄或字体过大时允许逐项阅读。 */
@Composable
internal fun ResourceGauges(resource: ResourceSummary) {
    val theme = MaterialTheme.colorScheme
    val colors = if (theme.surface.luminance() < 0.5f) {
        listOf(theme.primary, Color(0xFF78C6FF), Color(0xFF62DEBC), Color(0xFFFFB588))
    } else {
        listOf(theme.primary, Color(0xFF2676CE), Color(0xFF008872), Color(0xFFD06029))
    }
    val readings = gaugeReadings(resource)
    Panel {
        Heading("主机资源")
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val fontScale = LocalDensity.current.fontScale.coerceAtLeast(1f)
            val columns = when {
                maxWidth >= 536.dp * fontScale -> 4
                maxWidth >= 230.dp * fontScale -> 2
                else -> 1
            }
            val diameter = minOf(108.dp * fontScale, maxWidth / columns - 10.dp)
            Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                for (start in readings.indices step columns) {
                    Row(Modifier.fillMaxWidth()) {
                        for (index in start until start + columns) {
                            ResourceRing(readings[index], colors[index], diameter, Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

/** 进度从正上方顺时针绘制。缺失采样仅画中性底环，真实零值仍显示 0%。 */
@Composable
private fun ResourceRing(reading: GaugeReading, accent: Color, diameter: Dp, modifier: Modifier) {
    val theme = MaterialTheme.colorScheme
    val percent = reading.percent
    val track = if (percent == null) theme.outlineVariant else accent.copy(alpha = 0.15f)
    val label = if (percent == null) "—" else String.format(Locale.ROOT, "%.1f", percent).removeSuffix(".0") + "%"
    val numberSize = with(LocalDensity.current) { (diameter * 0.20f).toSp() }
    Column(modifier.semantics(mergeDescendants = true) {}, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(diameter), contentAlignment = Alignment.Center) {
            Canvas(Modifier.fillMaxSize()) {
                val stroke = Stroke(width = size.minDimension * 0.085f, cap = StrokeCap.Round)
                val inset = stroke.width / 2
                val radius = size.minDimension / 2 - inset
                drawCircle(track, radius = radius, style = stroke)
                if (percent != null && percent > 0) {
                    drawArc(accent, -90f, (percent * 3.6).toFloat(), false,
                        topLeft = Offset(inset, inset), size = Size(radius * 2, radius * 2), style = stroke)
                }
            }
            Text(label, fontSize = numberSize, fontWeight = FontWeight.Bold, maxLines = 1,
                color = if (percent == null) theme.onSurfaceVariant else theme.onSurface)
        }
        Spacer(Modifier.height(8.dp))
        Text(reading.label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        Text(reading.detail, style = MaterialTheme.typography.bodySmall,
            color = theme.onSurfaceVariant, textAlign = TextAlign.Center)
    }
}
