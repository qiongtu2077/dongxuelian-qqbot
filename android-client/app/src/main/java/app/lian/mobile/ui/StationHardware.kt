package app.lian.mobile.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import app.lian.mobile.R

internal val diskTint = Color(0xFF70E4F8)

// --- 硬件与水位共用实物边界 --- //

/** 两块硬件分别裁到轮廓边缘，透明区域不参与着色。预览和首页共用摆放比例。 */
@Composable
internal fun StationHardware(u: Dp, memory: Double?, disk: Double?, modifier: Modifier = Modifier) {
    Box(modifier.size(u * 282, u * 217)) {
        HardwareLevel(R.drawable.station_ram, memory, amber,
            Modifier.size(u * 154.5f, u * 114.5f))
        HardwareLevel(R.drawable.station_disk, disk, diskTint,
            Modifier.offset(u * 116, u * 104.5f).size(u * 155.5f, u * 111.25f))
    }
}

/** 失去采样立即还原银灰色。有效读数只在变化时过渡，静止后不再占用帧。 */
@Composable
private fun HardwareLevel(drawable: Int, percent: Double?, tint: Color, modifier: Modifier) {
    val level = animateFloatAsState((percent ?: 0.0).toFloat() / 100f, tween(520), label = "硬件水位")
    val gray = remember { ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) }) }
    // 保留金属的黑位和反光，水下暗部略带底色，亮部映射到对应的金色或青色。
    val submerged = remember(tint) {
        val matrix = ColorMatrix().apply { setToSaturation(0f) }
        val channels = floatArrayOf(tint.red, tint.green, tint.blue)
        for (i in channels.indices) {
            for (j in channels.indices) matrix[i, j] *= .77f + channels[i] * .21f
            matrix[i, 4] = channels[i] * 120f - 78f
        }
        ColorFilter.colorMatrix(matrix)
    }
    val painter = painterResource(drawable)
    // 投影单独绘制，避免水色沿阴影溢出。
    Image(painter, null, modifier.graphicsLayer {
        translationY = size.height * .045f
        alpha = .7f
    }, colorFilter = ColorFilter.tint(Color.Black), contentScale = ContentScale.FillBounds)
    Image(painter, null, modifier.graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
        .drawWithCache {
            val w = size.width
            val h = size.height
            val surface = Path()
            val body = Path()
            val liquid = Brush.verticalGradient(
                listOf(tint.copy(alpha = .16f), tint.copy(alpha = .18f), Color(0x38101821)))
            val line = Stroke(width = h * .012f)
            onDrawWithContent {
                drawContent()
                val fill = if (percent == null) 0f else level.value
                // 用同一张透明图的 alpha 遮罩保留金手指、盘片和轴承的金属明暗。
                drawRect(Color(0x78202930), blendMode = BlendMode.SrcAtop)
                if (fill <= 0f) return@onDrawWithContent
                val y = h * (1f - fill)
                val wave = minOf(h * .034f, y, h - y)
                surface.reset()
                surface.moveTo(0f, y)
                surface.cubicTo(w * .18f, y - wave, w * .32f, y + wave, w * .5f, y)
                surface.cubicTo(w * .68f, y - wave, w * .82f, y + wave, w, y)
                body.reset()
                body.addPath(surface)
                body.lineTo(w, h)
                body.lineTo(0f, h)
                body.close()
                clipPath(body) {
                    with(painter) { draw(size, colorFilter = submerged) }
                    drawRect(liquid, blendMode = BlendMode.SrcAtop)
                }
                if (fill < 1f) {
                    drawPath(surface, tint.copy(alpha = .44f), style = Stroke(h * .039f), blendMode = BlendMode.SrcAtop)
                    drawPath(surface, Color.White, style = line, blendMode = BlendMode.SrcAtop)
                }
            }
        }, colorFilter = gray, contentScale = ContentScale.FillBounds)
}
