package app.lian.mobile.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.lian.mobile.Appearance
import app.lian.mobile.BoardModel
import app.lian.mobile.R

private val lilac = Color(0xFFE5DEFF)
private val blush = Color(0xFFFFE5F5)

// --- 主题背景与首页插画 --- //

/** 使用本地渐变、星点和坐标格，普通模式沿用宿主底色。 */
internal fun Modifier.boardBackground(mode: Appearance): Modifier = when (mode) {
    Appearance.Lian -> background(Brush.linearGradient(listOf(lilac, Color(0xFFF5F4FF), blush, Color(0xFFDCEAFF))))
        .drawBehind {
            repeat(26) { i ->
                val center = Offset(size.width * (i * 37 % 101) / 100f, size.height * (i * 71 % 97) / 96f)
                val arm = (if (i % 3 == 0) 5 else 2).dp.toPx()
                drawLine(Color.White, center - Offset(arm, 0f), center + Offset(arm, 0f), 1.dp.toPx())
                drawLine(Color.White, center - Offset(0f, arm), center + Offset(0f, arm), 1.dp.toPx())
            }
        }
    Appearance.Endfield -> stationBackdrop()
    else -> this
}

/** 保留插画上方的人脸，左侧渐变托住在线状态文字。 */
@Composable
internal fun BlossomArtwork(modifier: Modifier) {
    Box(modifier.background(Brush.horizontalGradient(listOf(lilac, blush)))) {
        val frame = Modifier.align(Alignment.CenterEnd).fillMaxHeight().fillMaxWidth(.64f)
        val alignment = BiasAlignment(0f, -.68f)
        val cover = LocalBlossomCover.current
        if (cover != null) Image(cover, null, frame, contentScale = ContentScale.Crop, alignment = alignment)
        else if (LocalAppearance.current == Appearance.Endfield) {
            // 横屏只有选择主题时才需要这张预览，保持按需读取。
            Image(painterResource(R.drawable.lian_cover), null, frame, contentScale = ContentScale.Crop, alignment = alignment)
        }
        Box(Modifier.matchParentSize().background(Brush.horizontalGradient(
            0f to lilac, 0.35f to lilac, 0.66f to lilac.copy(alpha = 0f))))
    }
}

// --- 窄屏选项和主题偏好 --- //

/** 用实测文本宽度决定是否分行，大字时整项移动到下一行，避免把时间单位拆开。 */
@Composable
internal fun PortraitChoices(
    labels: List<String>, selected: Int, enabled: Boolean, strong: Boolean = true, select: (Int) -> Unit
) {
    val colors = MaterialTheme.colorScheme
    val type = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold)
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxWidth().clip(RoundedCornerShape(17.dp))
        .background(if (strong) colors.surfaceContainerHigh else colors.surface)
        .padding(3.dp).selectableGroup()) {
        val minimum = labels.maxOf { measurer.measure(it, style = type, softWrap = false).size.width }
        val perRow = with(density) {
            val minWidth = maxOf(48.dp.roundToPx(), minimum + 8.dp.roundToPx())
            val slots = (constraints.maxWidth / minWidth).coerceIn(1, labels.size)
            // 避免五项布局拆成四加一，最后一行单独占满整栏。
            if (labels.size == 5 && slots == 4) 3 else slots
        }
        Column {
            labels.indices.chunked(perRow).forEach { indices ->
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                    indices.forEach { index ->
                        val active = index == selected
                        val fill = if (!active) Color.Transparent else if (strong) colors.primary else colors.primaryContainer
                        val ink = if (!active) colors.onSurfaceVariant else if (strong) colors.onPrimary else colors.onPrimaryContainer
                        Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(14.dp))
                            .background(fill).selectable(active, enabled = enabled, role = Role.Tab) { select(index) }
                            .heightIn(min = 48.dp).padding(horizontal = 2.dp, vertical = 6.dp),
                            contentAlignment = Alignment.Center) {
                            Text(labels[index], color = ink, style = type,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium, textAlign = TextAlign.Center)
                        }
                    }
                }
            }
        }
    }
}

/** 新主题的预览并排显示，原有跟随系统、浅色与深色偏好仍可选。 */
@Composable
fun AppearancePicker(model: BoardModel) {
    val station = LocalAppearance.current == Appearance.Endfield
    val motion: @Composable () -> Unit = {
        Row(Modifier.fillMaxWidth().toggleable(model.stationMotion, role = Role.Switch,
            onValueChange = model::chooseStationMotion).padding(vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(end = 12.dp)) {
                Text("终末地动态视差", fontWeight = FontWeight.Bold)
                Text("轻倾手机或移动鼠标，首页图层随之移动。", style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Switch(model.stationMotion, onCheckedChange = null)
        }
    }
    val basics = listOf(Appearance.System, Appearance.Light, Appearance.Dark)
    if (!station) {
        Heading("主题预览")
        ThemePreviews(model)
        Heading("基础外观")
        PortraitChoices(basics.map { it.text }, basics.indexOf(model.appearance), model.canChooseAppearance) {
            model.chooseAppearance(basics[it])
        }
        Panel { motion() }
        return
    }
    AdaptiveSections(.55f, left = {
        Heading("主题预览")
        ThemePreviews(model)
        motion()
    }, right = {
        StationDisplayEntry(model)
        Heading("基础外观")
        for (mode in basics) {
            val selected = model.appearance == mode
            MenuRow(if (selected) Icons.Outlined.CheckCircle else Icons.Outlined.Settings,
                mode.text, if (selected) "当前使用" else "") { model.chooseAppearance(mode) }
        }
    })
}

/** 缩略图直接复用两个主题的首页画面，选中状态不依赖颜色区分。 */
@Composable
private fun ThemePreviews(model: BoardModel) {
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        for (mode in listOf(Appearance.Lian, Appearance.Endfield)) {
            val selected = model.appearance == mode
            val isLian = mode == Appearance.Lian
            val shape = boardShape(16.dp)
            Column(Modifier.weight(1f).fillMaxHeight().clip(shape).background(MaterialTheme.colorScheme.surface)
                .border(if (selected) 2.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, shape)
                .selectable(selected, enabled = model.canChooseAppearance, role = Role.RadioButton) { model.chooseAppearance(mode) }
                .padding(8.dp)) {
                Box(Modifier.fillMaxWidth().height(94.dp).clip(boardShape(11.dp)).boardBackground(mode),
                    contentAlignment = Alignment.Center) {
                    if (isLian) BlossomArtwork(Modifier.matchParentSize())
                    else {
                        StationDial(Modifier.fillMaxSize())
                        StationHardware(0.28.dp, 64.0, 41.0)
                    }
                }
                Row(Modifier.padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(mode.text, Modifier.weight(1f), fontWeight = FontWeight.Bold)
                    if (selected) Icon(Icons.Outlined.CheckCircle, "当前使用", Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)
                }
                Text(if (isLian) "竖屏 · 柔彩" else "横屏 · 资源中枢", Modifier.padding(horizontal = 6.dp),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
