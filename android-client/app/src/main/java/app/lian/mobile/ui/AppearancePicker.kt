package app.lian.mobile.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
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
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.lian.mobile.Appearance
import app.lian.mobile.BoardModel
import app.lian.mobile.R

private val lilac = Color(0xFFE5DEFF)
private val blush = Color(0xFFFFE5F5)
private val violet = Color(0xFF5841C5)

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
    Appearance.Endfield -> background(Brush.linearGradient(listOf(Color(0xFF222B2D), Color(0xFF101417), Color(0xFF191F20))))
        .drawBehind {
            val grid = 28.dp.toPx()
            val line = Color.White.copy(alpha = 0.043f)
            for (x in 0..(size.width / grid).toInt()) drawLine(line, Offset(x * grid, 0f), Offset(x * grid, size.height))
            for (y in 0..(size.height / grid).toInt()) drawLine(line, Offset(0f, y * grid), Offset(size.width, y * grid))
        }
    else -> this
}

/** 保留插画上方的人脸，左侧渐变托住在线状态文字。 */
@Composable
private fun BlossomArtwork(modifier: Modifier) {
    Box(modifier.background(Brush.horizontalGradient(listOf(lilac, blush)))) {
        Image(painterResource(R.drawable.lian_cover), null, Modifier.align(Alignment.CenterEnd)
            .fillMaxHeight().fillMaxWidth(0.64f), contentScale = ContentScale.Crop, alignment = BiasAlignment(0f, -0.68f))
        Box(Modifier.matchParentSize().background(Brush.horizontalGradient(
            0f to lilac, 0.35f to lilac, 0.66f to lilac.copy(alpha = 0f))))
    }
}

/** 莲莲首页的状态卡只显示已经核实的在线账号。 */
@Composable
fun BlossomStatus(title: String, qq: String?) {
    val shape = RoundedCornerShape(25.dp)
    Box(Modifier.fillMaxWidth().clip(shape).border(2.dp, Color.White, shape)) {
        BlossomArtwork(Modifier.matchParentSize())
        Column(Modifier.fillMaxWidth(0.60f).heightIn(min = 154.dp).padding(start = 18.dp, end = 8.dp, top = 14.dp, bottom = 14.dp),
            verticalArrangement = Arrangement.Center) {
            // 标识和号码保持整行，状态正文仍跟随系统字号换行。
            BasicText("✦  LIANBOARD", maxLines = 1, autoSize = TextAutoSize.StepBased(7.sp, 11.sp),
                style = TextStyle(fontWeight = FontWeight.Bold, color = violet, letterSpacing = 1.sp))
            Spacer(Modifier.height(8.dp))
            Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Black)
            if (!qq.isNullOrBlank()) BasicText(qq, maxLines = 1, autoSize = TextAutoSize.StepBased(8.sp, 16.sp),
                style = TextStyle(color = violet, fontWeight = FontWeight.Medium))
        }
    }
}

// --- 外观选择 --- //

/** 新主题的预览并排显示，原有跟随系统、浅色与深色偏好仍可选。 */
@Composable
fun AppearancePicker(model: BoardModel) {
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        for (mode in listOf(Appearance.Lian, Appearance.Endfield)) {
            val selected = model.appearance == mode
            val isLian = mode == Appearance.Lian
            val shape = RoundedCornerShape(16.dp)
            Column(Modifier.weight(1f).fillMaxHeight().clip(shape).background(MaterialTheme.colorScheme.surface)
                .border(if (selected) 2.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, shape)
                .selectable(selected, enabled = !model.busy, role = Role.RadioButton) { model.chooseAppearance(mode) }
                .padding(8.dp)) {
                Box(Modifier.fillMaxWidth().height(94.dp).clip(RoundedCornerShape(11.dp)).boardBackground(mode),
                    contentAlignment = Alignment.Center) {
                    if (isLian) BlossomArtwork(Modifier.matchParentSize())
                    else {
                        Image(painterResource(R.drawable.station_terrain), null,
                            Modifier.fillMaxSize(), contentScale = ContentScale.FillHeight)
                        Image(painterResource(R.drawable.station_hardware), null,
                            Modifier.fillMaxHeight(), contentScale = ContentScale.FillHeight)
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
    Heading("基础外观")
    for (mode in listOf(Appearance.System, Appearance.Light, Appearance.Dark)) {
        val selected = model.appearance == mode
        MenuRow(if (selected) Icons.Outlined.CheckCircle else Icons.Outlined.Settings,
            mode.text, if (selected) "当前使用" else "") { model.chooseAppearance(mode) }
    }
}
