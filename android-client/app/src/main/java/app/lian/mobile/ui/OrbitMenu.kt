package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path as WirePath
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.nativeCanvas
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.Dp
import androidx.core.graphics.PathParser
import android.graphics.*

// --- 控制台各功能的单色图标，统一使用 32 单位画板 --- //

internal enum class Mark(val outline: String) {
    Console("M3 3H29Q31 3 31 5V22Q31 24 29 24H3Q1 24 1 22V5Q1 3 3 3Z M4 6V21H28V6Z M8 8L15 13L8 18L6 16L11 13L6 10Z M16 15H24V18H16Z M12 25H20V27H26V29H6V27H12Z"),
    Groups("M11 8A5 5 0 1 0 21 8A5 5 0 1 0 11 8Z M2 12A3.5 3.5 0 1 0 9 12A3.5 3.5 0 1 0 2 12Z M23 12A3.5 3.5 0 1 0 30 12A3.5 3.5 0 1 0 23 12Z M0 25V21Q1 16 9 17Q6 20 6 25Z M32 25V21Q31 16 23 17Q26 20 26 25Z M8 29V23C8 13 24 13 24 23V29Z"),
    Logs("M4 2H20L27 9V14L24 17V11H18V5H7V26H13L12 29H4Z M10 10H16V13H10Z M10 16H20V19H10Z M25 17L28 20L18 30L14 31L15 27Z M26 16L29 13L32 16L29 19Z"),
    Resource("M16 1L30 8L16 15L2 8Z M2 12L16 19L30 12V17L16 24L2 17Z M2 20L16 27L30 20V25L16 32L2 25Z"),
    Chip("M6 6H26V26H6Z M10 10V22H22V10Z M12 12H20V20H12Z M9 1H12V6H9Z M15 1H18V6H15Z M21 1H24V6H21Z M9 26H12V31H9Z M15 26H18V31H15Z M21 26H24V31H21Z M1 9H6V12H1Z M1 15H6V18H1Z M1 21H6V24H1Z M26 9H31V12H26Z M26 15H31V18H26Z M26 21H31V24H26Z"),
    Persona("M16 1L29 6L27 20L16 31L5 20L3 6Z M7 10L8 15L14 17L13 13Z M25 10L19 13L18 17L24 15Z M12 21L16 25L20 21Z"),
    Guide("M1 4L14 7V30L1 26Z M18 7L31 4V26L18 30Z M4 9V11L11 13V11Z M4 15V17L11 19V17Z M21 11V13L28 11V9Z M21 17V19L28 17V15Z"),
    Gallery("M1 7H26V28H1Z M4 10V24L11 16L15 20L19 16L23 22V10Z M7 12H10V15H7Z M6 2H31V24H28V5H6Z"),
    Work("M16 1L30 9V24L16 32L2 24V9Z M16 5L6 11V22L16 28L26 22V11Z M9 13L16 9L23 13L16 17Z M9 16L15 20V25L9 21Z M17 20L23 16V21L17 25Z"),
    List("M4 2H28V30H4Z M8 7V10H11V7Z M14 7V10H24V7Z M8 14V17H11V14Z M14 14V17H24V14Z M8 21V24H11V21Z M14 21V24H24V21Z"),
    Server("M1 3H31V14H1Z M5 7V10H8V7Z M12 7V10H27V7Z M1 18H31V29H1Z M5 22V25H8V22Z M12 22V25H27V22Z"),
    Shield("M16 1L29 6V13Q29 24 16 31Q3 24 3 13V6Z M7 15L14 22L25 11L22 8L14 16L10 12Z"),
    Device("M6 1H26V31H6Z M9 5V24H23V5Z M14 26V29H18V26Z M12 9H20V17H12Z M14 11V15H18V11Z"),
    More("M16 1L29 8V24L16 31L3 24V8Z M7 14V18H11V14Z M14 14V18H18V14Z M21 14V18H25V14Z")
}


// --- 共用轨道与导线 --- //

private const val railAngle = -3f
private const val mainWidth = 86f

/** 横向偏移按同一条抛物线求值，让相邻行在分隔缝两侧延续同一弧度。 */
private fun bend(y: Float, main: Boolean) = y * y * if (main) .0026f else -.002f

/** 椭圆左半边给定高度的横坐标，和背景的 186 × 166 外环一致。 */
private fun rimX(y: Float, rear: Offset): Float {
    val t = (y - 177 - rear.y) / 166f
    return 390 + rear.x - 186 * sqrt(1f - t * t)
}

/** 左翼轴心位于 (130,194)，右翼轴心位于 (635,183)，整组倾斜以保持同一行的边线共线。 */
@Composable
internal fun OrbitRail(unit: Dp, main: Boolean, content: @Composable () -> Unit) {
    Box(Modifier.offset(unit * (if (main) 30 else 535), unit * (if (main) 54 else 63))
        .size(unit * 200, unit * (if (main) 280 else 240)).rotate(railAngle)) { content() }
}

/** 四路排线从菜单右缘接入圆环。两端分别沿前景和表盘移动，始终藏在按钮下。 */
@Composable
internal fun StationWires(unit: Dp, shift: State<Offset>) {
    val angle = Math.toRadians(railAngle.toDouble())
    val sin = sin(angle).toFloat()
    val cos = cos(angle).toFloat()
    val wire = remember { WirePath() }
    Canvas(Modifier.fillMaxSize()) {
        val scale = unit.toPx()
        val motion = shift.value
        val front = Offset(motion.x, motion.y * STATION_DEPTH_Y) * 6f
        val rear = front * -.5f
        val line = Stroke(scale * .48f)
        for (row in -2..1) {
            val dy = row * 56f
            val dx = bend(dy, true) + mainWidth / 2 - 1.5f
            val startX = 130 + dx * cos - dy * sin + front.x
            val startY = 194 + dx * sin + dy * cos + front.y
            // 接线端落在半径 186 × 166 的外环上，避开下方的 CPU 读数。
            val endY = 177 + rear.y + (startY - front.y - 177) * .91f
            for (i in 0..3) {
                val stripe = (i - 1.5f) * 1.65f
                val y = endY + stripe
                val endX = rimX(y, rear)
                val handle = (endX - startX) * .46f
                wire.reset()
                wire.moveTo(startX * scale, (startY + stripe) * scale)
                wire.cubicTo((startX + handle) * scale, (startY + stripe) * scale,
                    (endX - handle) * scale, y * scale, endX * scale, y * scale)
                drawPath(wire, Color(0xA4EEEDE6), style = line)
            }
            drawCircle(Color(0xFFFFE793), 1.15f * scale, Offset(rimX(endY, rear), endY) * scale)
        }
    }
}

// --- 独立触控和图标 --- //

/** 以中间一行为零点。主菜单独占一列，工具按左右两列对称放置。 */
@Composable
internal fun OrbitTile(unit: Dp, row: Int, column: Int, label: String, mark: Mark,
                       enabled: Boolean = true, action: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val glyph = remember(mark) { PathParser.createPathFromPathData(mark.outline).apply { fillType = Path.FillType.EVEN_ODD } }
    val main = column == 0
    val w = if (main) mainWidth else 51f
    val h = if (main) 50f else 43f
    val y = row * (if (main) 56f else 48f)
    val x = 100 + column * 28f
    // 留出上下边的最大横向差，整个曲面（含倾斜的角）都可触摸。
    val top = bend(y - h / 2, main)
    val bottom = bend(y + h / 2, main)
    val start = minOf(top, bottom, bend(y, main))
    val span = w + maxOf(top, bottom) - start
    val shape = remember(row, main) {
        GenericShape { size, _ ->
            val sx = size.width / span
            val a = (top - start) * sx
            val b = (bottom - start) * sx
            val mid = (bend(y, main) - start) * sx * 2 - (a + b) / 2
            val width = w * sx
            val height = size.height
            val r = 2.6f * sx
            val dt = 2f * r / height
            val upper = a + (mid - a) * dt
            val lower = b + (mid - b) * dt
            moveTo(a + r, 0f)
            lineTo(a + width - r, 0f)
            quadraticTo(a + width, 0f, upper + width, r)
            quadraticTo(mid + width, height / 2, lower + width, height - r)
            quadraticTo(b + width, height, b + width - r, height)
            lineTo(b + r, height)
            quadraticTo(b, height, lower, height - r)
            quadraticTo(mid, height / 2, upper, r)
            quadraticTo(a, 0f, a + r, 0f)
            close()
        }
    }
    val brush = remember {
        Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
            typeface = Typeface.create(Typeface.DEFAULT, 500, false)
            textAlign = Paint.Align.CENTER
        }
    }
    Canvas(Modifier.offset(unit * (x + start - w/2), unit * ((if (main) 140 else 120) + y - h/2))
        .size(unit * span, unit * h)
        .drawWithCache {
            // 后框直接复用命中轮廓，在裁剪前绘制，不把投影算进触控范围。
            val edge = (shape.createOutline(size, layoutDirection, this) as Outline.Generic).path
            val px = size.width / span
            val colors = when {
                pressed -> listOf(Color(0xFFFFF38A), Color(0xFFFFDC32), Color(0xFFFFBF12))
                enabled -> listOf(Color(0xDAE2E3E0), Color(0xF1F0EFEB), Color(0xE9C4C5C0))
                else -> listOf(Color(0xD5C3C3C0), Color(0xCFABABA9), Color(0xCB939392))
            }
            val pearl = Brush.linearGradient(colors, Offset(size.width * .32f, 0f),
                Offset(size.width * .45f, size.height))
            // 高光随每一行的曲率横移，连续的光带让面板看起来位于同一弧面。
            val light = if (main) .42f - y * .0018f else .48f - column * .26f + y * .0018f
            val glow = Brush.radialGradient(listOf(Color(0x7FFFFFFF), Color(0x00FFFFFF)),
                Offset(size.width * light, size.height * .35f), size.width * .61f)
            val bevel = Brush.linearGradient(listOf(Color(0xEEFFFFFF), Color(0x327E7E7B), Color(0xC2505253)),
                Offset.Zero, Offset(size.width * .3f, size.height))
            val rear = Stroke(.65f * px)
            val rim = Stroke(.42f * px)
            val inner = Stroke(.32f * px)
            onDrawBehind {
                translate(1.9f * px, 2.35f * px) {
                    drawPath(edge, Color(0x93404042))
                    drawPath(edge, Color(0xA18B8B89), style = rear)
                }
                drawPath(edge, pearl)
                drawPath(edge, glow)
                // 微亮倒角和灰色内缘共用同一曲线，横纵各自内收约 1.6 个画板单位。
                drawPath(edge, bevel, style = Stroke(px * 1.35f))
                drawPath(edge, Color(0xC9FFFEF7), style = rim)
                scale(1f - 3.2f / span, 1f - 3.2f / h) {
                    drawPath(edge, Color(0x88626363), style = inner)
                }
            }
        }
        .clip(shape).semantics { text = AnnotatedString(label) }
        .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button, onClick = action)) {
        val c = drawContext.canvas.nativeCanvas
        c.save()
        c.scale(size.width / span, size.height / h)
        // 图标和文字沿各自基线的切线布置，文字本身不再被拉斜。
        val iconSize = if (main) 20.5f else 16.5f
        val iconY = if (main) -7f else -6f
        c.save()
        c.translate(w/2 + bend(y + iconY, main) - start, h/2 + iconY)
        if (mark == Mark.Logs) {
            // 斜向高亮只衬在日志图标底部，和下方标题保留空隙。
            c.save()
            c.rotate(-6f)
            c.skew(-.32f, 0f)
            brush.color = 0xFFFFD520.toInt()
            c.drawRect(-9f, 5.5f, 13f, 9.5f, brush)
            c.restore()
        }
        c.translate(-iconSize/2, -iconSize/2)
        c.scale(iconSize/32, iconSize/32)
        brush.color = 0xFF252629.toInt()
        c.drawPath(glyph, brush)
        c.restore()
        brush.textSize = if (main) 10.3f else 8.5f
        val textY = if (main) 11.5f else 9.5f
        c.drawText(label, w/2 + bend(y + textY, main) - start,
            h/2 + textY - (brush.ascent() + brush.descent()) / 2, brush)
        c.restore()
    }
}
