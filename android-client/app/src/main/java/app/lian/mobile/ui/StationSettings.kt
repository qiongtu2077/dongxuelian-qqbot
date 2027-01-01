package app.lian.mobile.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import app.lian.mobile.Appearance
import app.lian.mobile.BuildConfig
import app.lian.mobile.R

// --- 共用双栏和应用标识 --- //

/** 横屏分开滚动两个业务区域，其他主题沿用外层单栏和原有阅读顺序。 */
@Composable
internal fun AdaptiveSections(
    leadingFraction: Float,
    left: @Composable () -> Unit,
    right: @Composable () -> Unit
) {
    if (LocalAppearance.current == Appearance.Endfield) {
        StationColumns(leadingFraction, left = { left() }, right = { right() })
    } else {
        left()
        right()
    }
}

/** 欢迎和关于页共用首页版本插图，文字保留折行空间，避免大字遮住人脸。 */
@Composable
internal fun StationProductBanner(name: String) {
    Box(
        Modifier.fillMaxWidth().clip(CutCornerShape(topEnd = 12.dp))
            .background(MaterialTheme.colorScheme.surface)
    ) {
        Box(Modifier.matchParentSize()) {
            Image(
                painterResource(R.drawable.lian_cover), null,
                Modifier.align(Alignment.CenterEnd).fillMaxHeight().fillMaxWidth(.63f),
                contentScale = ContentScale.Crop, alignment = BiasAlignment(0f, -.60f)
            )
            Box(Modifier.matchParentSize().background(Brush.horizontalGradient(
                0f to Color(0xFF1B1E21), .38f to Color(0xFF1B1E21),
                .66f to Color(0x881B1E21), 1f to Color.Transparent
            )))
        }
        Column(
            Modifier.fillMaxWidth(.68f).heightIn(min = 118.dp).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically)
        ) {
            Text("LIANBOARD", style = MaterialTheme.typography.labelMedium, color = amber, fontWeight = FontWeight.Black)
            Text(name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = Color.White)
            Text(BuildConfig.VERSION_NAME, style = MaterialTheme.typography.bodySmall, color = Color.White)
        }
    }
}

// --- 横屏确认与更新对话框 --- //

/** 根据实际窗口约束分配正文空间，长内容独立滚动，底部操作不随正文离开视野。 */
@Composable
internal fun StationDialogWindow(
    title: String,
    onDismiss: () -> Unit,
    secure: Boolean,
    actions: @Composable RowScope.() -> Unit,
    content: @Composable () -> Unit
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            securePolicy = if (secure) SecureFlagPolicy.SecureOn else SecureFlagPolicy.Inherit
        )
    ) {
        Surface(
            modifier = Modifier.safeDrawingPadding().padding(horizontal = 18.dp, vertical = 8.dp)
                .widthIn(max = if (secure) 488.dp else 728.dp).fillMaxWidth(),
            shape = CutCornerShape(topEnd = 12.dp),
            color = MaterialTheme.colorScheme.surface
        ) {
            Column(Modifier.padding(horizontal = 18.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Heading(title)
                HorizontalDivider()
                Box(Modifier.weight(1f, fill = false).fillMaxWidth()) { content() }
                Row(
                    Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End),
                    verticalAlignment = Alignment.CenterVertically, content = actions
                )
            }
        }
    }
}

/** 敏感确认保留防截屏策略，只有确认按钮才执行原始提交回调。 */
@Composable
internal fun StationConfirmDialog(title: String, message: String, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    StationDialogWindow(title, onDismiss, secure = true, actions = {
        OutlinedButton(onDismiss, Modifier.widthIn(min = 90.dp), shape = boardShape(4.dp)) { Text("取消") }
        Button(onConfirm, Modifier.widthIn(min = 110.dp), shape = boardShape(4.dp)) { Text("确认") }
    }) {
        Text(message, Modifier.verticalScroll(rememberScrollState()))
    }
}
