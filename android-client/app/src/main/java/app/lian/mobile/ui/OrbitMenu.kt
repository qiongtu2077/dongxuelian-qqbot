package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.nativeCanvas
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

// --- 弧线按钮 --- //

/** 对两列工具和四块主菜单使用相同的透视投影，保留独立的触控和读屏目标。 */
@Composable
internal fun OrbitTile(unit: Dp, x: Float, y: Float, skew: Float, label: String, mark: Mark,
                       main: Boolean = false, enabled: Boolean = true, action: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val glyph = remember(mark) { PathParser.createPathFromPathData(mark.outline).apply { fillType = Path.FillType.EVEN_ODD } }
    val w = if (main) 86f else 51f
    val h = if (main) 50f else 43f
    val brush = remember { Paint(Paint.ANTI_ALIAS_FLAG) }
    Canvas(Modifier.offset(unit * (x - w/2), unit * (y - h/2)).size(unit * w, unit * h)
        .semantics { text = AnnotatedString(label) }
        .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button, onClick = action)) {
        val c = drawContext.canvas.nativeCanvas
        c.save()
        c.scale(size.width / w, size.height / h)
        c.rotate(-2.7f, w/2, h/2)
        c.translate(-skew * h / 2, 0f)
        c.skew(skew, 0f)
        // 外轮廓跟随弧线切向，内层高光和暗边保持可辨识。
        brush.style = Paint.Style.STROKE
        brush.strokeWidth = 0.75f
        brush.color = 0x99f4f4ec.toInt()
        c.drawRoundRect(-1f,-1f,w+1,h+1,3f,3f,brush)
        brush.style = Paint.Style.FILL
        brush.alpha = 255
        val base = if (pressed) 0xffffde30.toInt() else if (enabled) 0xede8e7e3.toInt() else 0x999b9d9d.toInt()
        brush.shader = LinearGradient(0f,0f,w,h,base,if (pressed) 0xfff4bb15.toInt() else 0xe5bfbeb9.toInt(),Shader.TileMode.CLAMP)
        c.drawRoundRect(0f,0f,w,h,2.5f,2.5f,brush)
        brush.shader = null
        brush.color = 0x22ffffff
        c.drawRoundRect(3f,3f,w-3,h*0.48f,2f,2f,brush)
        brush.style = Paint.Style.STROKE
        brush.color = 0x77232321
        c.drawRoundRect(1.3f,1.3f,w-1.3f,h-1.3f,2f,2f,brush)
        c.translate(w/2,h/2)
        c.skew(-skew * 0.58f,0f)
        if (mark == Mark.Logs) {
            brush.color = 0xffffdc12.toInt()
            brush.strokeWidth = 2.5f
            c.drawArc(-14f,-21f,14f,7f,180f,85f,false,brush)
            c.drawArc(-14f,-21f,14f,7f,0f,85f,false,brush)
        }
        val iconSize = if (main) 22f else 18f
        c.save()
        c.translate(-iconSize/2,-iconSize/2-6.5f)
        c.scale(iconSize/32,iconSize/32)
        brush.style = Paint.Style.FILL
        brush.color = 0xff252528.toInt()
        c.drawPath(glyph,brush)
        c.restore()
        brush.textAlign = Paint.Align.CENTER
        brush.textSize = if (main) 11.5f else 9.5f
        brush.typeface = Typeface.DEFAULT_BOLD
        c.drawText(label,0f,if (main) 17.5f else 15f,brush)
        c.restore()
    }
}
