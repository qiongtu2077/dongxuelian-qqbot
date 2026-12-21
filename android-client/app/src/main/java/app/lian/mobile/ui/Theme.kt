package app.lian.mobile.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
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

/** 根据设置切换莲莲浅色与深色主题，保留用户系统字号。 */
@Composable
fun BoardTheme(appearance: Appearance, content: @Composable () -> Unit) {
    val useDark = appearance == Appearance.Dark || (appearance == Appearance.System && isSystemInDarkTheme())
    MaterialTheme(colorScheme = if (useDark) dark else light, content = content)
}

// --- 原生通用组件 --- //

/** 本地头像不依赖网络，也不向图片服务发送请求。 */
@Composable
fun Portrait(size: Dp) {
    Image(painterResource(R.drawable.lianlian), null, Modifier.size(size).clip(RoundedCornerShape(size * 0.29f)))
}

/** 窄屏信息卡允许文案换行，不固定容器高度。 */
@Composable
fun Panel(tint: Color = MaterialTheme.colorScheme.surface, content: @Composable ColumnScope.() -> Unit) {
    Surface(shape = RoundedCornerShape(22.dp), color = tint, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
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
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(MaterialTheme.colorScheme.surface)
        .clickable(onClick = onClick).padding(16.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Icon(icon, null, tint = MaterialTheme.colorScheme.primary)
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
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(0.38f))
        Text(value, fontWeight = FontWeight.Medium, modifier = Modifier.weight(0.62f))
    }
}

/** 按设备时区显示快照时间，避免将缓存误认作实时数据。 */
fun localTime(at: Long): String = SimpleDateFormat("MM-dd HH:mm:ss", Locale.CHINA).format(Date(at))
