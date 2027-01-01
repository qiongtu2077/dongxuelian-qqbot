package app.lian.mobile.ui

import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import app.lian.mobile.BoardModel
import app.lian.mobile.Page
import app.lian.mobile.StationDisplay

// --- 本机显示比例与可用空间 --- //

internal val LocalStationDisplay = staticCompositionLocalOf { StationDisplay() }
internal val LocalStationHeight = compositionLocalOf { 300.dp }

/** 不修改系统配置。界面倍率决定控件密度，字体倍率在现有系统字号上独立叠加。 */
@Composable
internal fun StationScale(display: StationDisplay, content: @Composable () -> Unit) {
    val system = LocalDensity.current
    val scaled = remember(system, display.uiPercent, display.fontPercent) {
        Density(system.density * display.uiPercent / 100f, system.fontScale * display.fontPercent / 100f)
    }
    CompositionLocalProvider(
        LocalStationDisplay provides display,
        LocalDensity provides scaled,
        LocalMinimumInteractiveComponentSize provides maxOf(48.dp, 4800.dp / display.uiPercent),
        content = content
    )
}

/** 每栏单独滚动，末行留出少量手势余地。 */
@Composable
internal fun StationScroll(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 6.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp), content = content)
}

/** 两栏按页面内容与本地偏好分配宽度，右栏换记录时不重置左栏的浏览位置。 */
@Composable
internal fun StationColumns(
    leadingFraction: Float = .40f,
    modifier: Modifier = Modifier,
    detailKey: Any? = null,
    narrowDetail: Boolean = false,
    left: @Composable ColumnScope.() -> Unit,
    right: @Composable ColumnScope.() -> Unit
) {
    BoxWithConstraints(modifier.fillMaxSize()) {
        val gap = 10.dp
        // 键盘只改变高度，不能因此销毁编辑器及其焦点。宽度不足才切换阅读顺序。
        val leading = LocalStationDisplay.current.leadingWidth(
            (maxWidth - gap).value, leadingFraction, LocalDensity.current.fontScale
        )
        CompositionLocalProvider(LocalStationHeight provides maxHeight) {
            if (leading == null && narrowDetail) {
                // 已有返回路径的详情在小窗独占阅读区，避免被长列表推到屏幕之外。
                key(detailKey) { StationScroll(content = right) }
            } else if (leading == null) {
                StationScroll {
                    left()
                    key(detailKey) { right() }
                }
            } else {
                Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                    StationScroll(Modifier.width(leading.dp), left)
                    key(detailKey) { StationScroll(Modifier.weight(1f), right) }
                }
            }
        }
    }
}

// --- 内页外壳与局部导航 --- //

/** 只保留当前功能相关的标签、返回和刷新，一级入口集中在圆盘主页。 */
@Composable
private fun StationTopBar(model: BoardModel) {
    val page = model.page
    val dispatcher = checkNotNull(LocalOnBackPressedDispatcherOwner.current).onBackPressedDispatcher
    val title = when (page) {
        Page.Tools -> model.tool.label
        Page.Control -> "终端控制"
        Page.Resources -> "资源中心"
        Page.More -> "其他设置"
        Page.GroupDetail -> Page.Groups.label
        Page.Detail -> Page.Logs.label
        else -> page.label
    }
    val refreshable = model.online && page in listOf(Page.Control, Page.Logs, Page.Resources, Page.Groups,
        Page.PrivateDetail, Page.Today, Page.Devices, Page.Incident, Page.Usage, Page.Detail)
    Row(Modifier.fillMaxWidth().heightIn(min = 49.dp).drawBehind {
        val y = size.height - .5.dp.toPx()
        drawLine(Color.White.copy(.16f), Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
    }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        // 与系统返回共用分发链，网页历史和未保存草稿可以优先处理。
        Box(Modifier.size(50.dp, 48.dp).clickable(role = Role.Button) { dispatcher.onBackPressed() },
            contentAlignment = Alignment.Center) {
            Box(Modifier.size(48.dp, 32.dp).clip(CutCornerShape(topEnd = 6.dp)).background(Color(0xFFE8EBE8)),
                contentAlignment = Alignment.Center) {
                Box(Modifier.align(Alignment.CenterStart).fillMaxHeight().width(4.dp).background(amber))
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, "返回", tint = Color(0xFF191C1E), modifier = Modifier.size(23.dp))
            }
        }
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = if (page == Page.Logs) Modifier.widthIn(max = 148.dp) else Modifier.weight(1f))
        if (page == Page.Logs) Box(Modifier.weight(1f)) { LogSections(model) }
        if (refreshable) {
            IconButton(model::refresh, enabled = !model.busy) {
                Icon(Icons.Outlined.Refresh, "刷新", modifier = Modifier.size(22.dp))
            }
        }
    }
}

/** 断线和操作结果占用有限高度，较长的原因可展开阅读，重试不重复提交原操作。 */
@Composable
private fun StationNotice(model: BoardModel) {
    val offline = model.profile != null && !model.online && model.page != Page.Verify && !model.busy
    val text = when {
        offline && model.profile?.connection?.pending == true -> "配对回执未确认，请重新连接以恢复绑定。"
        offline -> "无法连接服务器，当前仅能查看上次保存的状态。" + model.notice
        else -> model.notice
    }
    if (text.isBlank()) return
    var expanded by remember(text) { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().background(if (offline) colors.errorContainer else colors.surfaceVariant)
        .padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f).clickable { expanded = true }.padding(vertical = 7.dp),
            color = if (offline) colors.onErrorContainer else colors.onSurfaceVariant,
            maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
        if (offline) TextButton(onClick = model::retry) { Text("重新连接", color = colors.onErrorContainer) }
    }
    if (expanded) StationDialogWindow("状态详情", { expanded = false }, secure = true, actions = {
        TextButton({ expanded = false }) { Text("关闭") }
    }) { Text(text, Modifier.verticalScroll(rememberScrollState())) }
}

/** 大面积雾灰与暗橄榄色柔光衬托内容，斜面限于边缘，避免纹理干扰正文。 */
internal fun Modifier.stationBackdrop(): Modifier = drawWithCache {
    val w = size.width
    val h = size.height
    // 渐变仅在尺寸改变时重建，滚动和键盘输入不解码图片也不做实时模糊。
    val base = Brush.linearGradient(listOf(Color(0xFF272C30), Color(0xFF1C2124), Color(0xFF131619)),
        Offset(w * .13f, 0f), Offset(w * .64f, h))
    val haze = Brush.radialGradient(listOf(Color(0x425A676B), Color.Transparent),
        Offset(w * .76f, -h * .11f), maxOf(w * .49f, 1f))
    val warmth = Brush.radialGradient(listOf(Color(0x355D5C41), Color.Transparent),
        Offset(w * .14f, h * 1.16f), maxOf(w * .55f, 1f))
    val stripe = Brush.linearGradient(
        .0f to Color.Transparent, .72f to Color.Transparent, .721f to Color(0x06FFFFFF),
        .79f to Color(0x03FFFFFF), .791f to Color.Transparent, 1f to Color.Transparent,
        start = Offset(0f, h * .5f), end = Offset(w, h)
    )
    onDrawBehind {
        drawRect(base)
        drawRect(haze)
        drawRect(warmth)
        drawRect(stripe)
    }
}

/** 所有内页共用安静的底色，手势、挖孔和输入法空间由外层统一扣除。 */
@Composable
internal fun StationWorkspace(model: BoardModel) {
    val page = model.page
    val tool = page == Page.Tools && model.online
    val section = when (page) {
        Page.GroupDetail -> Page.Groups
        Page.Detail -> Page.Logs
        else -> page
    }
    Box(Modifier.fillMaxSize().stationBackdrop()) {
        Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
            if (page != Page.Welcome) Box(Modifier.padding(horizontal = 14.dp)) { StationTopBar(model) }
            StationNotice(model)
            Box(Modifier.fillMaxWidth().weight(1f)) {
                if (tool) {
                    // WebView 管理网页内滚动，外面不要再包可滚动的原生列。
                    ToolScreen(model, Modifier.fillMaxSize())
                } else key(section) {
                    Box(Modifier.fillMaxSize().padding(start = 14.dp, end = 14.dp, top = 9.dp, bottom = 4.dp)) {
                        PageContent(model)
                    }
                }
                if (model.busy) LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp), color = amber)
            }
        }
    }
}
