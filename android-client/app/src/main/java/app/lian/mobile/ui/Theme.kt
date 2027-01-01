package app.lian.mobile.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.lian.mobile.Appearance
import app.lian.mobile.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// --- 竖屏亮暗色板与莲莲插画色板 --- //

private val light = lightColorScheme(
    primary = Color(0xFF3554B8), onPrimary = Color.White, primaryContainer = Color(0xFFE4EBFF),
    onPrimaryContainer = Color(0xFF1C357E), secondary = Color(0xFF4D6584),
    secondaryContainer = Color(0xFFE7EDF8), onSecondaryContainer = Color(0xFF293F60),
    tertiary = Color(0xFF147260), tertiaryContainer = Color(0xFFD6F5EA), onTertiaryContainer = Color(0xFF005042),
    surface = Color.White, background = Color(0xFFF3F6FB), onBackground = Color(0xFF182237),
    onSurface = Color(0xFF182237), surfaceVariant = Color(0xFFEBF0F8), onSurfaceVariant = Color(0xFF526078),
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFF8FAFF),
    surfaceContainer = Color(0xFFF0F4FB), surfaceContainerHigh = Color(0xFFEBEFF8),
    surfaceContainerHighest = Color(0xFFE2E9F6), outlineVariant = Color(0xFFDCE3EF),
    outline = Color(0xFF77849B), error = Color(0xFFAE382F)
)
private val dark = darkColorScheme(
    primary = Color(0xFFADC3FF), onPrimary = Color(0xFF142A59), primaryContainer = Color(0xFF243B64),
    onPrimaryContainer = Color(0xFFDEE9FF), secondary = Color(0xFFB7C7DE),
    secondaryContainer = Color(0xFF303E54), onSecondaryContainer = Color(0xFFE5EDF9),
    tertiary = Color(0xFF7EDBC0), tertiaryContainer = Color(0xFF173F39), onTertiaryContainer = Color(0xFFA4F4D9),
    surface = Color(0xFF1B2230), background = Color(0xFF10151F), onBackground = Color(0xFFEDF1FB),
    onSurface = Color(0xFFEDF1FB), surfaceVariant = Color(0xFF283244), onSurfaceVariant = Color(0xFFB2BFD2),
    surfaceContainerLowest = Color(0xFF10151F), surfaceContainerLow = Color(0xFF171E2B),
    surfaceContainer = Color(0xFF202938), surfaceContainerHigh = Color(0xFF283344),
    surfaceContainerHighest = Color(0xFF313D52), outlineVariant = Color(0xFF364256),
    outline = Color(0xFF909EB6), error = Color(0xFFFFAB9B)
)

// --- 主题色和组件形状 --- //

internal val LocalAppearance = staticCompositionLocalOf { Appearance.System }
private val blossom = light.copy(
    primary = Color(0xFF6144C2), primaryContainer = Color(0xFFEDE7FF), onPrimaryContainer = Color(0xFF402787),
    secondary = Color(0xFF805674), secondaryContainer = Color(0xFFFFEAF5), onSecondaryContainer = Color(0xFF713A61),
    background = Color(0xFFF8F6FF), onBackground = Color(0xFF25213F), onSurface = Color(0xFF25213F),
    surface = Color(0xFFFFFEFF), surfaceVariant = Color(0xFFF2EEFC), onSurfaceVariant = Color(0xFF635E79),
    surfaceContainerLow = Color(0xFFFAF8FF), surfaceContainer = Color(0xFFF6F2FF),
    surfaceContainerHigh = Color(0xFFF1ECFF), surfaceContainerHighest = Color(0xFFEAE2F9),
    outlineVariant = Color(0xFFE3DDF1), outline = Color(0xFF86809C)
)

private val portraitType = Typography().let { type ->
    type.copy(
        titleLarge = type.titleLarge.copy(fontSize = 23.sp, lineHeight = 30.sp, fontWeight = FontWeight.Bold),
        titleMedium = type.titleMedium.copy(fontSize = 17.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold),
        titleSmall = type.titleSmall.copy(fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold),
        bodyLarge = type.bodyLarge.copy(fontSize = 15.sp, lineHeight = 22.sp, letterSpacing = .1.sp),
        bodyMedium = type.bodyMedium.copy(fontSize = 14.sp, lineHeight = 20.sp, letterSpacing = .1.sp),
        bodySmall = type.bodySmall.copy(fontSize = 12.sp, lineHeight = 18.sp, letterSpacing = .1.sp),
        labelMedium = type.labelMedium.copy(fontSize = 12.sp, lineHeight = 17.sp, letterSpacing = .1.sp)
    )
}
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

// --- 竖屏图像与主题生命周期 --- //

private val LocalAvatar = compositionLocalOf<ImageBitmap?> { null }
internal val LocalBlossomCover = compositionLocalOf<ImageBitmap?> { null }

/** 头像与插画跨页面复用，离开竖屏主题时释放引用。解码和纹理预热不占用主线程。 */
@Composable
private fun portraitBitmap(resource: Int, sample: Int = 1): ImageBitmap? {
    val resources = LocalContext.current.resources
    val image by produceState<ImageBitmap?>(null, resources, resource, sample) {
        value = withContext(Dispatchers.Default) {
            val options = BitmapFactory.Options().apply { inSampleSize = sample }
            BitmapFactory.decodeResource(resources, resource, options).apply { prepareToDraw() }.asImageBitmap()
        }
    }
    return image
}

/** 普通主题共用竖屏素材。终末地由表盘和各页自己管理图片，不常驻第二套图像。 */
@Composable
fun BoardTheme(appearance: Appearance, content: @Composable () -> Unit) {
    val scheme = when (appearance) {
        Appearance.Endfield -> terminal
        Appearance.Lian -> blossom
        Appearance.System -> if (isSystemInDarkTheme()) dark else light
        Appearance.Light -> light
        Appearance.Dark -> dark
    }
    val portrait = appearance != Appearance.Endfield
    // 源头像宽 903 像素，普通密度使用半尺寸已足够覆盖最大 144dp 的头像。
    val sample = if (LocalDensity.current.density <= 3f) 2 else 1
    val avatar = if (portrait) portraitBitmap(R.drawable.lianlian, sample) else null
    val cover = if (portrait) portraitBitmap(R.drawable.lian_cover) else null
    CompositionLocalProvider(LocalAppearance provides appearance, LocalAvatar provides avatar,
        LocalBlossomCover provides cover) {
        MaterialTheme(colorScheme = scheme,
            typography = if (appearance == Appearance.Endfield) stationType else portraitType,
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
    // 横屏运行概览也有一枚独立小头像，按需读取，不让所有横屏内页常驻大图。
    val avatar = if (LocalAppearance.current == Appearance.Endfield) portraitBitmap(R.drawable.lianlian, 2)
        else LocalAvatar.current
    val frame = Modifier.size(size).clip(RoundedCornerShape(size * .29f))
    if (avatar == null) Box(frame.background(MaterialTheme.colorScheme.primaryContainer))
    else Image(avatar, null, frame)
}

/** 窄屏信息卡允许文案换行，不固定容器高度。 */
@Composable
fun Panel(tint: Color = MaterialTheme.colorScheme.surface, content: @Composable ColumnScope.() -> Unit) {
    val station = LocalAppearance.current == Appearance.Endfield
    val shape = boardShape(18.dp)
    val frameBorder = if (station) Modifier else Modifier.border(
        .7.dp, MaterialTheme.colorScheme.outlineVariant.copy(.63f), shape
    )
    Surface(shape = shape, color = tint, modifier = Modifier.fillMaxWidth().then(frameBorder)) {
        val frame = if (station) Modifier.drawBehind {
            drawLine(Color.White.copy(.13f), Offset.Zero, Offset(size.width, 0f), 1.5.dp.toPx())
        }.padding(horizontal = 13.dp, vertical = 11.dp) else Modifier.padding(horizontal = 16.dp, vertical = 14.dp)
        Column(frame, verticalArrangement = Arrangement.spacedBy(if (station) 7.dp else 10.dp), content = content)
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
    if (LocalAppearance.current != Appearance.Endfield) {
        PortraitGroup { PortraitRow(icon, title, hint, onClick) }
        return
    }
    Row(Modifier.fillMaxWidth().clip(boardShape(18.dp)).background(MaterialTheme.colorScheme.surface)
        .clickable(onClick = onClick).heightIn(min = 50.dp).padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
        Icon(icon, null, Modifier.size(21.dp), tint = MaterialTheme.colorScheme.primary)
        Column(Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.SemiBold)
            if (hint.isNotEmpty()) Hint(hint)
        }
        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

// --- 竖屏分组列表 --- //

/** 相关入口共用一个外轮廓，图标、标题和箭头遵循统一的起始位置。 */
@Composable
internal fun PortraitGroup(content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().clip(shape).background(colors.surface)
        .border(.7.dp, colors.outlineVariant.copy(.63f), shape), content = content)
}

/** 分隔线从文字列开始，警告与普通入口同时以符号和色调区分。 */
@Composable
internal fun PortraitRow(icon: ImageVector, title: String, hint: String = "", onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val warning = icon == Icons.Outlined.Warning
    val accent = if (warning) colors.error else colors.primary
    val divider = colors.outlineVariant.copy(.58f)
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick)
        .heightIn(min = 60.dp).drawBehind {
            drawLine(divider, Offset(62.dp.toPx(), size.height), Offset(size.width, size.height), 1.dp.toPx())
        }.padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(36.dp).background(accent.copy(.11f), RoundedCornerShape(11.dp)),
            contentAlignment = Alignment.Center) {
            Icon(icon, null, Modifier.size(20.dp), tint = accent)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            if (hint.isNotBlank()) Text(hint, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
        }
        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, Modifier.size(20.dp), tint = colors.outline)
    }
}

/** 资料字段在较小屏幕上为值保留折行空间。 */
@Composable
fun Fact(label: String, value: String) {
    val station = LocalAppearance.current == Appearance.Endfield
    val style = MaterialTheme.typography.bodyMedium
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(if (station) 8.dp else 12.dp)) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(0.38f), style = style)
        Text(value, fontWeight = FontWeight.Medium, modifier = Modifier.weight(0.62f), style = style, textAlign = TextAlign.End)
    }
}

/** 按设备时区显示快照时间，避免将缓存误认作实时数据。 */
fun localTime(at: Long): String = SimpleDateFormat("MM-dd HH:mm:ss", Locale.CHINA).format(Date(at))
