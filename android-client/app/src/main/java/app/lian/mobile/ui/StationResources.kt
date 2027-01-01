package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.lian.mobile.BoardModel
import app.lian.mobile.Page
import app.lian.mobile.data.ResourceSummary
import java.util.Locale

// --- 机械仪表、实际读数与主机状态 --- //

/** 与首页共用同一组硬件和水位，表镜大小仅服从当前栏宽度。 */
@Composable
private fun StationResourceDial(memory: Double?, disk: Double?, modifier: Modifier) {
    BoxWithConstraints(modifier.aspectRatio(1.08f).clip(CircleShape), contentAlignment = Alignment.Center) {
        StationDial(Modifier.fillMaxSize())
        StationHardware(maxHeight / 296, memory, disk)
    }
}

/** 精度和缺样标记不随仪表大小改变，确保有效零值与缺失数据可区分。 */
private fun GaugeReading.formatted(): String =
    percent?.let { String.format(Locale.ROOT, "%.1f%%", it) } ?: "—"

/** 颜色与首页水位对应，下方保留完整的容量和采样说明。 */
@Composable
private fun StationMeter(label: String, reading: GaugeReading, tint: Color, roomy: Boolean) {
    val style = MaterialTheme.typography
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
        Text(label, style = if (roomy) style.labelLarge else style.labelMedium, fontWeight = FontWeight.Bold, color = tint)
        Text(reading.formatted(), style = if (roomy) style.displaySmall else style.headlineSmall, fontWeight = FontWeight.Black)
        Text(reading.detail, style = style.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** 处理器条按像素裁到真实百分比；没有读数时只绘制中性底格。 */
@Composable
private fun StationCpu(reading: GaugeReading) {
    val track = MaterialTheme.colorScheme.outlineVariant
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp)) {
        Text("CPU 占用", fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
        Canvas(Modifier.weight(1f).height(11.dp)) {
            val count = 30
            val slot = size.width / count
            val width = slot * .72f
            val limit = size.width * (reading.percent?.toFloat() ?: 0f) / 100
            repeat(count) { index ->
                val x = index * slot
                drawRect(track, Offset(x, 0f), Size(width, size.height))
                val lit = (limit - x).coerceIn(0f, width)
                if (lit > 0f) drawRect(amber, Offset(x, 0f), Size(lit, size.height))
            }
        }
        Text(reading.formatted(), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
    }
}

/** 大内存与小窗口使用同一份实测数据，缩放后优先保留读数的可读空间。 */
@Composable
private fun StationMonitor(resource: ResourceSummary) {
    val gauges = remember(resource) { gaugeReadings(resource) }
    val scale = LocalDensity.current.fontScale
    val usable = LocalStationHeight.current
    val gap = ((usable - 205.dp) * .065f).coerceIn(6.dp, 15.dp)
    Surface(Modifier.fillMaxWidth(), shape = CutCornerShape(topEnd = 10.dp)) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = gap), verticalArrangement = Arrangement.spacedBy(gap)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically) {
                Heading("主机资源")
                Text(gauges[1].detail, style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                // 短边 360dp 的手机也能在首屏同时读到内存、磁盘和处理器。
                val dialWidth = minOf(maxWidth * .54f, (usable * .52f).coerceIn(116.dp, 246.dp))
                val showDial = maxWidth >= 245.dp * scale
                val labelSpace = if (showDial) maxWidth - dialWidth - 12.dp else maxWidth
                val largeText = usable >= 355.dp && labelSpace >= 136.dp * scale
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (showDial) StationResourceDial(gauges[0].percent, gauges[3].percent,
                        Modifier.width(dialWidth))
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(gap)) {
                        StationMeter("内存占用", gauges[0], amber, largeText)
                        StationMeter("磁盘占用", gauges[3], diskTint, largeText)
                    }
                }
            }
            StationCpu(gauges[1])
            val free = gauges[2]
            Text("可用内存  ${free.formatted()}  ·  ${free.detail}", style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

// --- 运行与任务 --- //

/** 分组显示策略和队列，较窄时整行换列，避免字段和值互相挤压。 */
@Composable
internal fun StationLimitFacts(facts: List<Pair<String, String>>) {
    val scale = LocalDensity.current.fontScale
    val roomy = LocalStationHeight.current >= 350.dp
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val columns = if (maxWidth >= 275.dp * scale) 2 else 1
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            facts.chunked(columns).forEach { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    row.forEach { (label, value) ->
                        if (roomy && columns == 2) Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Hint(label)
                            Text(value, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
                        } else Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(7.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.bodySmall)
                            Text(value, Modifier.weight(1f), fontWeight = FontWeight.Bold, textAlign = TextAlign.End,
                                style = MaterialTheme.typography.labelLarge)
                        }
                    }
                }
            }
        }
    }
}

/** 左侧监测与右侧任务分别滚动，浏览任务时无需反复回到顶部读取资源。 */
@Composable
internal fun StationResources(model: BoardModel, resource: ResourceSummary) {
    StationColumns(.50f, left = {
        StationMonitor(resource)
        MenuRow(Icons.AutoMirrored.Outlined.List, "模型用量", "查看调用次数和 Token 用量") {
            model.navigate(Page.Usage)
        }
    }, right = {
        ResourceLimits(resource)
        ResourceTasks(model, resource)
    })
}
