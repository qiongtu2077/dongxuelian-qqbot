package app.lian.mobile.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.lian.mobile.Appearance
import app.lian.mobile.R
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val light = lightColorScheme(
    primary = Color(0xFF6247C2), onPrimary = Color.White, primaryContainer = Color(0xFFE9E4FF),
    onPrimaryContainer = Color(0xFF30235F), secondaryContainer = Color(0xFFEAE5FF),
    onSecondaryContainer = Color(0xFF5033B3), surface = Color.White, background = Color(0xFFF6F6FC),
    onBackground = Color(0xFF202038), onSurface = Color(0xFF22223A), surfaceVariant = Color(0xFFF1EFFB),
    onSurfaceVariant = Color(0xFF656781), outlineVariant = Color(0xFFE5E3F1), outline = Color(0xFF76758F)
)
private val dark = darkColorScheme(
    primary = Color(0xFFBCB8FF), onPrimary = Color(0xFF262047), primaryContainer = Color(0xFF35345F),
    onPrimaryContainer = Color(0xFFEDEAFF), secondaryContainer = Color(0xFF393860),
    onSecondaryContainer = Color(0xFFC4BEFF), surface = Color(0xFF202542), background = Color(0xFF15152C),
    onBackground = Color(0xFFECEBFF), onSurface = Color(0xFFECEBFF), surfaceVariant = Color(0xFF2E3353),
    onSurfaceVariant = Color(0xFFB7BAD6), outlineVariant = Color(0xFF414667), outline = Color(0xFFAAACCB)
)

// --- 主题色和组件形状 --- //

internal val LocalAppearance = staticCompositionLocalOf { Appearance.System }
private val blossom = light.copy(
    primary = Color(0xFF604AD3), primaryContainer = Color(0xFFEDE9FF),
    secondaryContainer = Color(0xFFECE7FF), onSecondaryContainer = Color(0xFF5435BB),
    background = Color(0xFFF6F7FE), onBackground = Color(0xFF232443), onSurface = Color(0xFF232443),
    surface = Color(0xFFFFFEFF), surfaceVariant = Color(0xFFF4F1FF), onSurfaceVariant = Color(0xFF555576)
)
private val terminal = darkColorScheme(
    primary = amber, onPrimary = Color(0xFF181A19), primaryContainer = Color(0xFF39372B),
    onPrimaryContainer = Color(0xFFFFE979), secondary = diskTint, onSecondary = Color(0xFF102B2F),
    secondaryContainer = Color(0xFF42484C), onSecondaryContainer = Color(0xFFF3F5F4),
    background = Color(0xFF101316), onBackground = Color(0xFFF4F5F1),
    surface = Color(0xFF23272A), onSurface = Color(0xFFF4F5F1), surfaceVariant = Color(0xFF33383C),
    onSurfaceVariant = Color(0xFFBCC4C7), outline = Color(0xFF838B8E), outlineVariant = Color(0xFF40474B),
    surfaceContainer = Color(0xFF262B2F), surfaceContainerHigh = Color(0xFF303538),
    surfaceContainerHighest = Color(0xFF383E41), error = Color(0xFFFFA18F)
)

// 短屏压缩的是默认行间距，字号仍跟随系统无障碍设置和用户选择。
private val stationType = Typography().let { type ->
    type.copy(
        titleLarge = type.titleLarge.copy(fontSize = 20.sp, lineHeight = 26.sp),
        titleMedium = type.titleMedium.copy(fontSize = 16.sp, lineHeight = 21.sp),
        titleSmall = type.titleSmall.copy(fontSize = 14.sp, lineHeight = 19.sp),
        bodyLarge = type.bodyLarge.copy(fontSize = 15.sp, lineHeight = 20.sp),
        bodyMedium = type.bodyMedium.copy(fontSize = 13.sp, lineHeight = 18.sp),
        bodySmall = type.bodySmall.copy(fontSize = 12.sp, lineHeight = 16.sp),
        labelLarge = type.labelLarge.copy(fontSize = 14.sp, lineHeight = 19.sp)
    )
}

/** 旧模式仍使用独立的明暗色板，只有终末地采用硬边框。 */
@Composable
fun BoardTheme(appearance: Appearance, content: @Composable () -> Unit) {
    val scheme = when (appearance) {
        Appearance.Endfield -> terminal
        Appearance.Lian -> blossom
        Appearance.System -> if (isSystemInDarkTheme()) dark else light
        Appearance.Light -> light
        Appearance.Dark -> dark
    }
    CompositionLocalProvider(LocalAppearance provides appearance) {
        MaterialTheme(colorScheme = scheme,
            typography = if (appearance == Appearance.Endfield) stationType else MaterialTheme.typography,
            content = content)
    }
}

/** 横屏面板从右上角切入，竖屏主题保留原有圆角。 */
@Composable
internal fun boardShape(radius: Dp) = if (LocalAppearance.current == Appearance.Endfield)
    CutCornerShape(topEnd = radius.coerceIn(4.dp, 9.dp)) else RoundedCornerShape(radius)

// --- 原生通用组件 --- //

/** 本地头像不依赖网络，也不向图片服务发送请求。 */
@Composable
fun Portrait(size: Dp) {
    Image(painterResource(R.drawable.lianlian), null, Modifier.size(size).clip(RoundedCornerShape(size * 0.29f)))
}

/** 窄屏信息卡允许文案换行，不固定容器高度。 */
@Composable
fun Panel(tint: Color = MaterialTheme.colorScheme.surface, content: @Composable ColumnScope.() -> Unit) {
    val station = LocalAppearance.current == Appearance.Endfield
    Surface(shape = boardShape(22.dp), color = tint, modifier = Modifier.fillMaxWidth()) {
        val frame = if (station) Modifier.drawBehind {
            drawLine(Color.White.copy(.13f), Offset.Zero, Offset(size.width, 0f), 1.5.dp.toPx())
        }.padding(horizontal = 13.dp, vertical = 11.dp) else Modifier.padding(18.dp)
        Column(frame, verticalArrangement = Arrangement.spacedBy(if (station) 7.dp else 12.dp), content = content)
    }
}

/** 显示次级文字及时间说明。 */
@Composable
fun Hint(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
}

/** 图标入口使用整行点击，辅助说明随宽度折行。 */
@Composable
fun MenuRow(icon: ImageVector, title: String, hint: String = "", onClick: () -> Unit) {
    val station = LocalAppearance.current == Appearance.Endfield
    val spacing = if (station) Modifier.heightIn(min = 50.dp).padding(horizontal = 12.dp, vertical = 9.dp)
        else Modifier.padding(16.dp)
    Row(Modifier.fillMaxWidth().clip(boardShape(18.dp)).background(MaterialTheme.colorScheme.surface)
        .clickable(onClick = onClick).then(spacing), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (station) 9.dp else 14.dp)) {
        Icon(icon, null, if (station) Modifier.size(21.dp) else Modifier, tint = MaterialTheme.colorScheme.primary)
        Column(Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.SemiBold)
            if (hint.isNotEmpty()) Hint(hint)
        }
        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** 资料字段在较小屏幕上为值保留折行空间。 */
@Composable
fun Fact(label: String, value: String) {
    val station = LocalAppearance.current == Appearance.Endfield
    val style = if (station) MaterialTheme.typography.bodyMedium else LocalTextStyle.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(if (station) 8.dp else 16.dp)) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(0.38f), style = style)
        Text(value, fontWeight = FontWeight.Medium, modifier = Modifier.weight(0.62f), style = style,
            textAlign = if (station) TextAlign.End else TextAlign.Unspecified)
    }
}

/** 按设备时区显示快照时间，避免将缓存误认作实时数据。 */
fun localTime(at: Long): String = SimpleDateFormat("MM-dd HH:mm:ss", Locale.CHINA).format(Date(at))
