package app.lian.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import app.lian.mobile.BoardModel
import app.lian.mobile.Page
import app.lian.mobile.StationDisplay
import kotlin.math.roundToInt

// --- 设置入口与即时预览 --- //

/** 两个显示倍率独立列出，避免把字号误当成全局缩放。 */
@Composable
internal fun StationDisplayEntry(model: BoardModel) {
    val display = model.stationDisplay
    MenuRow(Icons.Outlined.Settings, Page.Display.label,
        "界面 ${display.uiPercent}%  ·  字体 ${display.fontPercent}%") { model.navigate(Page.Display) }
}

/** 以当前密度为基准替换而非叠乘已保存值，让设置控件本身在拖动时保持稳定。 */
@Composable
private fun DisplaySample(draft: StationDisplay) {
    val current = LocalStationDisplay.current
    val density = LocalDensity.current
    val sample = Density(
        density.density * draft.uiPercent / current.uiPercent,
        density.fontScale * draft.fontPercent / current.fontPercent
    )
    Panel {
        Heading("效果预览")
        CompositionLocalProvider(LocalDensity provides sample) {
            Column(Modifier.fillMaxWidth().clip(CutCornerShape(topEnd = 8.dp))
                .background(Color(0xFF141719)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                Text("主机资源", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text("内存占用", style = MaterialTheme.typography.bodyMedium, color = amber)
                Text("62.5%", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Black)
                Text("示例读数", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        val left = 40 + draft.splitOffset
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            for ((part, label) in listOf(left to "左栏", (100 - left) to "右栏")) {
                Column(Modifier.weight(part.toFloat()), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Box(Modifier.fillMaxWidth().height(5.dp).background(if (label == "左栏") amber else diskTint))
                    Text("$label $part%", style = MaterialTheme.typography.labelMedium)
                }
            }
        }
        Hint("以默认 40% 的左栏为例。实际宽度会为两栏文字留出空间。")
    }
}

// --- 分档调节与统一应用 --- //

/** 拖动和无障碍调节都对齐到同一档位，百分比变化只更新本地预览。 */
@Composable
private fun DisplaySlider(label: String, value: Int, range: IntRange, step: Int, onChange: (Int) -> Unit) {
    val formatted = if (range.first >= 0) "$value%" else when {
        value == 0 -> "默认"
        value > 0 -> "+$value 个百分点"
        else -> "$value 个百分点"
    }
    Column {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(label, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
            Text(formatted, color = amber, fontWeight = FontWeight.Bold)
        }
        Slider(value.toFloat(), { onChange(it.roundToInt()) },
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
            valueRange = range.first.toFloat()..range.last.toFloat(), steps = (range.last - range.first) / step - 1)
    }
}

/** 仅保存显示偏好。旋转时保留待应用值，未提交离开时允许取消。 */
@Composable
internal fun StationDisplaySettings(model: BoardModel) {
    val saved = model.stationDisplay
    var ui by rememberSaveable { mutableIntStateOf(saved.uiPercent) }
    var font by rememberSaveable { mutableIntStateOf(saved.fontPercent) }
    var split by rememberSaveable { mutableIntStateOf(saved.splitOffset) }
    var discard by remember { mutableStateOf(false) }
    val draft = StationDisplay(ui, font, split)
    val dirty = draft != saved
    BackHandler(enabled = dirty) { discard = true }
    StationColumns(.39f, left = {
        DisplaySample(draft)
        Hint("设置只在本机的终末地横屏内页生效。首页圆盘保持原有比例。")
    }, right = {
        Panel {
            DisplaySlider("界面大小", ui, StationDisplay.uiRange, 5) { ui = it }
            DisplaySlider("字体大小", font, StationDisplay.fontRange, 5) { font = it }
            DisplaySlider("左栏宽度", split, StationDisplay.splitRange, 1) { split = it }
            HorizontalDivider()
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton({ ui = 100; font = 100; split = 0 }, Modifier.weight(1f),
                    enabled = draft != StationDisplay(), shape = boardShape(4.dp)) { Text("恢复默认") }
                Button({ model.saveStationDisplay(draft) }, Modifier.weight(1f),
                    enabled = dirty, shape = boardShape(4.dp)) { Text(if (dirty) "应用设置" else "已应用") }
            }
        }
    })
    if (discard) StationConfirmDialog("放弃显示调整？", "这次调整还没有应用，返回后将保留之前的设置。",
        onDismiss = { discard = false }, onConfirm = { discard = false; model.back() })
}
