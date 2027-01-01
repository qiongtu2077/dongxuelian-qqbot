package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path as WirePath
import androidx.compose.ui.graphics.drawscope.Stroke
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
    Console("M2 4H30V24H2Z M5 7V21H27V7Z M8 10L14 14L8 18V15L10 14L8 13Z M15 16H23V19H15Z M11 25H21V27H26V29H6V27H11Z"),
    Groups("M16 1L23 5V13L16 17L9 13V5Z M1 16L7 13L13 17V21L9 24H1Z M31 16L25 13L19 17V21L23 24H31Z M16 18L24 23V30H8V23Z"),
    Logs("M5 3H21L27 9V15L24 18V11H19V6H8V25H15L13 28H5Z M10 10H17V13H10Z M10 16H21V19H10Z M29 14L32 17L19 30L15 31L16 27Z"),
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

/** 四路排线从菜单右缘接入圆环。两端分别沿前景和地形层移动，始终藏在按钮下。 */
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
    val brush = remember { Paint(Paint.ANTI_ALIAS_FLAG) }
    Canvas(Modifier.offset(unit * (x + start - w/2), unit * ((if (main) 140 else 120) + y - h/2))
        .size(unit * span, unit * h)
        .border(unit * .85f, Color.White.copy(alpha = .84f), shape)
        .clip(shape).semantics { text = AnnotatedString(label) }
        .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button, onClick = action)) {
        val c = drawContext.canvas.nativeCanvas
        c.save()
        c.scale(size.width / span, size.height / h)
        val base = if (pressed) 0xffffea5a.toInt() else if (enabled) 0xf2fcfbf5.toInt() else 0xb6b5b5b5.toInt()
        brush.shader = LinearGradient(0f, 0f, span * .25f, h, base,
            if (pressed) 0xfff7bf15.toInt() else 0xdbb4b4b1.toInt(), Shader.TileMode.CLAMP)
        brush.style = Paint.Style.FILL
        brush.alpha = 255
        c.drawRect(0f, 0f, span, h, brush)
        brush.shader = null
        brush.color = 0x23212328
        c.drawRect(0f, h - 2f, span, h, brush)
        // 图标和文字沿各自基线的切线布置，文字本身不再被拉斜。
        val iconSize = if (main) 22f else 18f
        c.save()
        c.translate(w/2 + bend(y - 6.5f, main) - start, h/2 - 6.5f)
        if (mark == Mark.Logs) {
            brush.style = Paint.Style.STROKE
            brush.color = 0xffffd812.toInt()
            brush.strokeWidth = 2.2f
            c.drawArc(-14f, -14f, 14f, 14f, 180f, 85f, false, brush)
            c.drawArc(-14f, -14f, 14f, 14f, 0f, 85f, false, brush)
        }
        c.translate(-iconSize/2, -iconSize/2)
        c.scale(iconSize/32, iconSize/32)
        brush.style = Paint.Style.FILL
        brush.color = 0xff242529.toInt()
        c.drawPath(glyph, brush)
        c.restore()
        brush.textAlign = Paint.Align.CENTER
        brush.textSize = if (main) 11.5f else 9.5f
        brush.typeface = Typeface.DEFAULT_BOLD
        c.drawText(label, w/2 + bend(y + (if (main) 12f else 10f), main) - start,
            h/2 + (if (main) 17f else 14f), brush)
        c.restore()
    }
}
