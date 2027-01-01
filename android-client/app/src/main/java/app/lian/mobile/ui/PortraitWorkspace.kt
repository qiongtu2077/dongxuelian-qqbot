package app.lian.mobile.ui

import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.lian.mobile.BoardModel
import app.lian.mobile.Page
import app.lian.mobile.mainPages
import kotlinx.coroutines.launch

// --- 竖屏栏目与工具栏 --- //

/** 图标按 24 单位画板绘制，标签与页标题分离，避免资源页使用日历图标。 */
private enum class DestinationIcon(val page: Page, val caption: String, val outline: String) {
    Home(Page.Home, "首页", "M3 10L12 3L21 10V19Q21 21 19 21H15V14H9V21H5Q3 21 3 19Z"),
    Control(Page.Control, "控制", "M4 7H8M13 7H20M4 17H12M17 17H20M8 7a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0M12 17a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0"),
    Logs(Page.Logs, "日志", "M5 3H15L20 8V20Q20 21 19 21H5Q4 21 4 20V4Q4 3 5 3M14 3V9H20M8 13H16M8 17H13"),
    Resources(Page.Resources, "资源", "M4 19a10 10 0 1 1 16 0ZM12 15L17 9M6 13H7M12 7V8M12 14a1 1 0 1 0 0 2a1 1 0 1 0 0 -2"),
    More(Page.More, "其他", "M4 4H10V10H4ZM14 4H20V10H14ZM4 14H10V20H4ZM17 14V20M14 17H20")
}

/** 选中栏目同时改变线条粗细、底色和文字权重，最小热区为整列。 */
@Composable
private fun PortraitNavigation(active: Page, navigate: (Page) -> Unit) {
    val palette = MaterialTheme.colorScheme
    Surface(color = palette.surface, shadowElevation = 3.dp) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Row(Modifier.widthIn(max = 620.dp).fillMaxWidth().selectableGroup()
                .padding(horizontal = 5.dp, vertical = 4.dp)) {
                DestinationIcon.entries.forEach { item ->
                    val selected = item.page == active
                    val color = if (selected) palette.primary else palette.onSurfaceVariant
                    val path = remember(item) { PathParser().parsePathString(item.outline).toPath() }
                    Column(Modifier.weight(1f).clip(RoundedCornerShape(15.dp))
                        .selectable(selected, role = Role.Tab) { navigate(item.page) }
                        .heightIn(min = 58.dp).padding(vertical = 4.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically)) {
                        Box(Modifier.size(48.dp, 30.dp).background(
                            if (selected) palette.primaryContainer else Color.Transparent, RoundedCornerShape(15.dp)
                        ), contentAlignment = Alignment.Center) {
                            Canvas(Modifier.size(23.dp)) {
                                scale(size.width / 24f, pivot = Offset.Zero) {
                                    drawPath(path, color, style = Stroke(if (selected) 2.2f else 1.75f,
                                        cap = StrokeCap.Round, join = StrokeJoin.Round))
                                }
                            }
                        }
                        Text(item.caption, color = color, style = MaterialTheme.typography.labelMedium,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium, maxLines = 1)
                    }
                }
            }
        }
    }
}

/** 主页只说明控制台连接，账号是否在线由下面的机器人卡片单独展示。 */
@Composable
private fun ConnectionLabel(model: BoardModel) {
    val colors = MaterialTheme.colorScheme
    val text = if (model.online) "已连接" else if (model.busy) "连接中" else "离线"
    val tone = when {
        model.online -> if (colors.surface.luminance() > .5f) Color(0xFF146B54) else Color(0xFF77E4BB)
        model.busy -> colors.primary
        else -> colors.error
    }
    Row(Modifier.background(tone.copy(.10f), CircleShape).padding(horizontal = 9.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(7.dp).background(tone, CircleShape))
        Text(text, color = tone, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelMedium)
    }
}

/** 子页面统一转交系统返回链，避免跳过网页历史、弹层和未保存提示。 */
@Composable
private fun PortraitHeader(model: BoardModel, showBack: Boolean) {
    val dispatcher = checkNotNull(LocalOnBackPressedDispatcherOwner.current).onBackPressedDispatcher
    val home = model.page == Page.Home
    val title = when (model.page) {
        Page.Tools -> model.tool.label
        Page.Control -> "终端控制"
        Page.Resources -> "资源中心"
        Page.More -> "其他设置"
        else -> model.page.label
    }
    val canRefresh = model.online && model.page in listOf(Page.Home, Page.Control, Page.Resources,
        Page.Logs, Page.Groups, Page.PrivateDetail, Page.Today, Page.Devices, Page.Incident, Page.Usage, Page.Detail)
    val colors = MaterialTheme.colorScheme
    Row(Modifier.widthIn(max = 648.dp).fillMaxWidth().heightIn(min = 56.dp)
        .padding(start = if (showBack) 5.dp else 18.dp, end = 9.dp, top = 3.dp, bottom = 3.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        if (showBack) IconButton({ dispatcher.onBackPressed() }) {
            Icon(Icons.AutoMirrored.Outlined.ArrowBack, "返回", tint = colors.onSurface)
        }
        Column(Modifier.weight(1f)) {
            Text(title, style = if (showBack) MaterialTheme.typography.titleMedium else MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.ExtraBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (home) {
                val name = model.profile?.connection?.target?.name
                if (!name.isNullOrBlank() && name != title) {
                    Text(name, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        if (home) ConnectionLabel(model)
        if (canRefresh) IconButton(model::refresh, enabled = !model.busy) {
            Box(Modifier.size(36.dp).background(colors.surface, CircleShape), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.Refresh, "刷新", modifier = Modifier.size(21.dp), tint = colors.primary)
            }
        }
    }
}

// --- 可滚动内容和异常提示 --- //

/** 合并离线原因与重试入口，避免同一错误在两个提示面板中重复。 */
@Composable
private fun PortraitNotice(model: BoardModel) {
    val offline = model.profile != null && !model.online && model.page != Page.Verify && !model.busy
    if (!offline && model.notice.isBlank()) return
    val scheme = MaterialTheme.colorScheme
    if (!offline) {
        Surface(Modifier.fillMaxWidth(), color = scheme.surfaceVariant, shape = boardShape(14.dp)) {
            Text(model.notice, Modifier.padding(13.dp), color = scheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodyMedium)
        }
        return
    }
    val pending = model.profile?.connection?.pending == true
    Surface(Modifier.fillMaxWidth(), color = scheme.errorContainer, shape = boardShape(16.dp)) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 9.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Outlined.Warning, null, Modifier.size(19.dp))
                Text("无法连接服务器", Modifier.weight(1f), fontWeight = FontWeight.Bold)
                TextButton(onClick = model::retry, colors = ButtonDefaults.textButtonColors(contentColor = scheme.onErrorContainer)) {
                    Text("重新连接")
                }
            }
            Text(when {
                pending -> "配对回执未确认。重新连接即可恢复绑定，无需重复提交配对码。"
                model.notice.isNotBlank() -> model.notice
                else -> "当前仅能查看上次保存的状态。"
            }, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/** 仅记录浏览位置。表单和设备资料仍随原页面移除，不将敏感文本放入状态持有器。 */
@Composable
internal fun PortraitWorkspace(model: BoardModel) {
    val page = model.page
    val tab = page in mainPages
    val imeVisible = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    val scope = rememberCoroutineScope()
    val positions = mainPages.associateWith { dest ->
        key(dest, if (dest == Page.Logs) model.query.section else null) { rememberScrollState() }
    }
    val position = positions[page] ?: key(page) { rememberScrollState() }
    Column(Modifier.fillMaxSize().boardBackground(model.appearance).safeDrawingPadding(),
        horizontalAlignment = Alignment.CenterHorizontally) {
        if (page != Page.Welcome) PortraitHeader(model, !tab || model.nestedLogs)
        if (page == Page.Logs) Box(Modifier.widthIn(max = 648.dp).fillMaxWidth()) { LogSections(model) }
        Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.TopCenter) {
            if (page == Page.Tools && model.online) {
                ToolScreen(model, Modifier.fillMaxSize())
            } else key(page) {
                PortraitContent(model, position)
            }
            if (model.busy) LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp))
        }
        if (tab && !imeVisible) PortraitNavigation(page) { destination ->
            // 再点当前栏目回到顶部，不多发一次接口请求。
            if (destination == page && !model.nestedLogs) scope.launch { position.animateScrollTo(0) }
            else model.navigate(destination)
        }
    }
}

/** 小屏留足文字宽度，平板限制阅读行长，输入时允许末个按钮整体滚入视口。 */
@Composable
private fun PortraitContent(model: BoardModel, scroll: ScrollState) {
    BoxWithConstraints(Modifier.widthIn(max = 648.dp).fillMaxSize()) {
        val side = when {
            maxWidth < 360.dp -> 12.dp
            maxWidth >= 520.dp -> 22.dp
            else -> 16.dp
        }
        val top = if (model.page == Page.Welcome) (maxHeight * .035f).coerceIn(10.dp, 38.dp) else 7.dp
        Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(start = side, end = side,
            top = top, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            PortraitNotice(model)
            PageContent(model)
        }
    }
}
