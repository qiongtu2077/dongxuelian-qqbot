package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.res.painterResource
import app.lian.mobile.R
import kotlin.math.cos
import kotlin.math.sin

// --- 背板和环形机架 --- //

private val hub = Offset(390f, 177f)
private val face = Rect(212f, 19f, 568f, 335f)
private val frost = Color(0xFFE8E8DE)

/** 只有首页表镜绘制电路；资源仪表和主题缩略图使用同一外壳及纯色磨砂内衬。 */
@Composable
internal fun StationDial(modifier: Modifier, homeLens: Boolean = false) {
    val board = if (homeLens) painterResource(R.drawable.station_circuit) else null
    Canvas(modifier) {
        val k = size.height / 372f
        val originX = (size.width / k - 760f) / 2
        scale(k, k, Offset.Zero) {
            translate(originX, 6f) {
                chassis()
                // 走线只出现在表镜内部，用周边暗角和左上柔光分开玻璃与下方基板。
                val lens = Path().apply { addOval(face) }
                clipPath(lens) {
                    if (board != null) {
                        translate(face.left, face.top) { with(board) { draw(face.size) } }
                    } else {
                        drawOval(Brush.linearGradient(listOf(Color(0xFF464B4D), Color(0xFF25292A),
                            Color(0xFF181B1D)), face.topLeft, face.bottomRight), face.topLeft, face.size)
                    }
                    drawOval(Brush.radialGradient(listOf(Color(0x98121417), Color(0x42171C21),
                        Color(0x33141719), Color(0xCD010203)), hub, 179f), face.topLeft, face.size)
                    drawOval(Brush.linearGradient(listOf(Color(0x2ECFD5DC), Color(0x0AC9D0D6), Color.Transparent),
                        Offset(293f, 30f), Offset(397f, 171f)), face.topLeft, face.size)
                }
                bezel()
            }
        }
    }
}

/** 菜单两侧只有环境反光和同心机械刻线，内外两圈共用水平轴心。 */
private fun DrawScope.chassis() {
    val back = Offset(-140f, -6f)
    val extent = Size(1040f, 372f)
    drawRect(Brush.linearGradient(listOf(Color(0xFF101115), Color(0xFF1D1E1D), Color(0xFF0D1013)),
        Offset(150f, 0f), Offset(540f, 360f)), back, extent)
    for ((position, tint) in listOf(Offset(130f, 212f) to Color(0x645A583E),
        Offset(628f, 238f) to Color(0x6148503F), Offset(590f, 19f) to Color(0x4350545C))) {
        drawCircle(Brush.radialGradient(listOf(tint, Color.Transparent), position, 183f), 183f, position)
    }
    for (radius in listOf(318f, 334f, 358f)) {
        val corner = hub - Offset(radius, radius - 40)
        val frame = Size(radius * 2, (radius - 40) * 2)
        drawOval(Color(0x25BCC0BB), corner, frame, style = Stroke(.45f))
        for (a in listOf(170f, -18f)) {
            drawArc(Color(0x2A979B96), a, 9f, false, corner, frame, style = Stroke(if (radius == 318f) 4f else 1f))
        }
    }
    // 把斜切机架压在外框下，留出两侧菜单和排线的暗背景。
    drawOval(Brush.sweepGradient(listOf(Color(0xFF191D1F), Color(0xFF0A0A09), Color(0xFF30302A),
        Color(0xFF0A0B0D), Color(0xFF202329), Color(0xFF191D1F)), hub), Offset(186f, -7f), Size(408f, 368f))
    drawOval(Color(0xFF0B0D0F), Offset(195f, 2f), Size(390f, 350f))
}

// --- 表镜边缘与刻度 --- //

/** 镀层的高光断面和阴影分开绘制，刻度位置与四路排线的椭圆落点一致。 */
private fun DrawScope.bezel() {
    val steel = Brush.sweepGradient(listOf(Color(0xFF4F5153), Color(0xFF111316), Color(0xFFBBBAB1),
        Color(0xFF2C2F32), Color(0xFF101115), Color(0xFF626364), Color(0xFFBCBDB6),
        Color(0xFF4A4B49), Color(0xFF18191D), Color(0xFF4F5153)), hub)
    drawOval(steel, Offset(195f, 2f), Size(390f, 350f), style = Stroke(1.3f))
    drawOval(steel, face.topLeft, face.size, style = Stroke(2.4f))
    drawOval(Color(0xC20A0A0B), Offset(213f, 20f), Size(354f, 314f), style = Stroke(1.6f))
    drawOval(Color(0x82968555), Offset(209.5f, 16.5f), Size(361f, 321f), style = Stroke(.45f))
    // 细刻度和整十刻度共用参数角，左右对称，避免透视椭圆的等距圆弧错位。
    for (n in 0 until 180) {
        val angle = n * Math.PI / 90
        val dir = Offset(cos(angle).toFloat(), sin(angle).toFloat())
        val inner = hub + Offset(dir.x * 181.8f, dir.y * 161.8f)
        val major = n % 5 == 0
        drawLine(if (major) Color(0xADA59873) else Color(0x687F8183),
            inner, inner + dir * (if (major) 2.5f else 1.1f), if (major) .65f else .45f)
    }
    val rim = Rect(204f, 11f, 576f, 343f)
    for (angle in listOf(134f, 157f, 181f, 205f, -42f, -18f, 6f, 30f)) {
        drawArc(Color(0xFF525658), angle, 20f, false, rim.topLeft, rim.size, style = Stroke(4f))
        drawArc(frost, angle, 20f, false, rim.topLeft, rim.size, style = Stroke(2.65f))
    }
    for (angle in listOf(176f, -23f, 25f)) {
        drawArc(amber, angle, 1.8f, false, rim.topLeft, rim.size, style = Stroke(2.8f))
    }
}
