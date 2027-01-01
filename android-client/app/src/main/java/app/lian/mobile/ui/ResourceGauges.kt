package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.lian.mobile.data.ResourceSummary
import java.util.Locale

// --- 主机采样 --- //

internal data class GaugeReading(val label: String, val percent: Double?, val detail: String)

/** 小容量保留 MB，较大的容量使用与服务端相同的 1024 进制换算。 */
private fun capacity(mb: Long): String = if (mb < 1024) "$mb MB"
    else String.format(Locale.ROOT, "%.2f GB", mb / 1024.0)

/** 已用、可用内存来自同一份采样。磁盘保留空间不属于普通用户可用空间，直接使用系统上报的占比。 */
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

// --- 竖屏主机监控 --- //

/** 内存只画一个占用环，同时给出已用和可用容量；处理器与磁盘另用独立的水平标尺。 */
@Composable
internal fun ResourceGauges(resource: ResourceSummary) {
    val theme = MaterialTheme.colorScheme
    val dark = theme.surface.luminance() < 0.5f
    val processor = if (dark) Color(0xFF78C6FF) else Color(0xFF2676CE)
    val disk = if (dark) Color(0xFF62DEBC) else Color(0xFF008872)
    val readings = gaugeReadings(resource)
    val free = resource.available?.takeIf { readings[2].percent != null }?.let(::capacity)
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    Panel {
        Heading("主机资源")
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            if (maxWidth >= 230.dp * scale) {
                val diameter = minOf(114.dp * scale, maxWidth * .40f)
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(19.dp)) {
                    ResourceRing(readings[0], theme.primary, diameter)
                    MemoryDetails(readings[0], readings[2], free, Modifier.weight(1f))
                }
            } else {
                val diameter = minOf(124.dp, maxWidth)
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    ResourceRing(readings[0], theme.primary, diameter)
                    MemoryDetails(readings[0], readings[2], free, Modifier.fillMaxWidth())
                }
            }
        }
        HorizontalDivider()
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            if (maxWidth >= 305.dp * scale) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                    ResourceBar(readings[1], processor, Modifier.weight(1f))
                    ResourceBar(readings[3], disk, Modifier.weight(1f))
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    ResourceBar(readings[1], processor, Modifier.fillMaxWidth())
                    ResourceBar(readings[3], disk, Modifier.fillMaxWidth())
                }
            }
        }
    }
}

/** 小数保留一位，未采样与有效的零读数明确区分。 */
private fun GaugeReading.figure() = percent?.let {
    String.format(Locale.ROOT, "%.1f", it).removeSuffix(".0") + "%"
} ?: "—"

/** 合并同一内存快照的说明，容量分母保留原精度。 */
@Composable
private fun MemoryDetails(used: GaugeReading, available: GaugeReading, free: String?, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Column {
            Text(used.label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(used.detail, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        }
        Column {
            Text(available.label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(if (free == null) available.detail else "$free · ${available.figure()}",
                style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
        }
    }
}

/** 文字和进度取同一采样值，缺少数据时仅保留中性底轨。 */
@Composable
private fun ResourceBar(reading: GaugeReading, tint: Color, modifier: Modifier) {
    val shape = RoundedCornerShape(6.dp)
    Column(modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(reading.label, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(reading.figure(), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        }
        Box(Modifier.fillMaxWidth().height(7.dp).background(MaterialTheme.colorScheme.outlineVariant.copy(.65f), shape)) {
            val percent = reading.percent
            if (percent != null && percent > 0) Box(Modifier.fillMaxHeight()
                .fillMaxWidth((percent / 100.0).toFloat()).background(tint, shape))
        }
        Text(reading.detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** 进度从正上方顺时针绘制。缺失采样仅画中性底环，真实零值仍显示 0%。 */
@Composable
private fun ResourceRing(reading: GaugeReading, accent: Color, diameter: Dp) {
    val theme = MaterialTheme.colorScheme
    val percent = reading.percent
    val track = if (percent == null) theme.outlineVariant else accent.copy(alpha = 0.15f)
    val label = reading.figure()
    val numberSize = with(LocalDensity.current) { (diameter * 0.20f).toSp() }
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
}
