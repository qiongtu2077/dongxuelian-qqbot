package app.lian.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import app.lian.mobile.*

/** 以固定顺序提供五个主要栏目，详情页保留上级导航位置。 */
private fun tabIcon(page: Page): ImageVector = when (page) {
    Page.Home -> Icons.Outlined.Home
    Page.Control -> Icons.Outlined.Build
    Page.Logs -> Icons.AutoMirrored.Outlined.List
    Page.Resources -> Icons.Outlined.DateRange
    else -> Icons.Outlined.Settings
}

/** 原生页面框架与系统返回行为。登录前不展示任何受保护的页面入口。 */
@Composable
fun Board(model: BoardModel) {
    val page = model.page
    val tab = page in mainPages
    val station = model.appearance == Appearance.Endfield
    val hub = station && page == Page.Home
    val canBack = page != Page.Welcome && page != Page.Home
    BackHandler(enabled = canBack || model.busy) { model.back() }
    if (station) {
        // 首页按硬件图层的实际尺寸排版，内页和对话框使用独立的本机显示倍率。
        val screen = LocalConfiguration.current
        val system = LocalDensity.current
        val factor = minOf(screen.screenWidthDp / 850f, screen.screenHeightDp / 420f).coerceIn(1f, 1.24f)
        val baseline = remember(system, factor) { Density(system.density * factor, system.fontScale) }
        if (hub) StationHome(model, Modifier.fillMaxSize().displayCutoutPadding())
        CompositionLocalProvider(LocalDensity provides baseline) {
            StationScale(model.stationDisplay) {
                if (!hub) StationWorkspace(model)
                model.prompt?.let { ActionPrompt(model, it) }
                UpdateDialog(model.updates, model.prompt == null && page in listOf(Page.Home, Page.About))
            }
        }
        return
    }
    // 切换日志栏目回到顶部，同一栏目查看详情后保留浏览位置。
    val logsScroll = key(model.query.section) { rememberScrollState() }
    Column(Modifier.fillMaxSize().boardBackground(model.appearance)
        .windowInsetsPadding(WindowInsets.safeDrawing).imePadding()) {
        if (page != Page.Welcome) Header(model, canBack && (!tab || model.nestedLogs))
        if (page == Page.Logs) LogSections(model)
        if (model.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (page == Page.Tools && model.online) {
            ToolScreen(model, Modifier.weight(1f).fillMaxWidth())
        } else key(page) {
            val scroll = if (page == Page.Logs) logsScroll else rememberScrollState()
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).padding(horizontal = 18.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)) {
                if (model.notice.isNotEmpty()) {
                    Panel(MaterialTheme.colorScheme.surfaceVariant) { Text(model.notice) }
                }
                if (model.profile != null && !model.online && page != Page.Verify && !model.busy) {
                    Panel(MaterialTheme.colorScheme.errorContainer) {
                        Text("无法连接服务器", fontWeight = FontWeight.Bold)
                        Text(if (model.profile?.connection?.pending == true)
                            "配对回执未确认。请重新连接以恢复绑定，无需重复提交配对码。"
                        else "当前仅能查看上次保存的状态。")
                        TextButton(onClick = model::retry) { Text("重新连接") }
                    }
                }
                PageContent(model)
                Spacer(Modifier.height(10.dp))
            }
        }
        if (tab) NavigationBar(containerColor = MaterialTheme.colorScheme.surface,
            windowInsets = WindowInsets(0,0,0,0)) {
            mainPages.forEach { item ->
                NavigationBarItem(selected = page == item, onClick = { model.navigate(item) },
                    icon = { Icon(tabIcon(item), null) }, label = { Text(if (item == Page.Home) "首页" else if (item == Page.Logs) "日志" else item.label) })
            }
        }
    }
    model.prompt?.let { ActionPrompt(model, it) }
    UpdateDialog(model.updates, model.prompt == null && page in listOf(Page.Home,Page.About))
}

/** 普通主题和横屏共用业务入口，横屏的列表与详情保留同一份列表状态。 */
@Composable
internal fun PageContent(model: BoardModel) {
    when (model.page) {
        Page.Tools -> Unit // 断线时仅保留外层的重连提示。
        Page.Welcome -> Welcome(model)
        Page.Paste, Page.Manual, Page.Address -> PairForm(model)
        Page.Verify -> ConfirmServer(model)
        Page.Home, Page.Today -> Overview(model)
        Page.Groups, Page.GroupDetail -> when {
            model.appearance == Appearance.Endfield -> StationGroups(model)
            model.page == Page.GroupDetail -> GroupDetail(model)
            else -> Groups(model)
        }
        Page.PrivateDetail -> PrivateDetail(model)
        Page.Control -> Control(model)
        Page.Resources -> Resources(model)
        Page.Logs, Page.Detail -> if (model.appearance == Appearance.Endfield) StationLogs(model) else Logs(model)
        Page.Incident -> Logs(model)
        Page.Usage -> Usage(model)
        Page.Devices -> Devices(model)
        Page.AlertsPage -> NotificationSettings(model)
        Page.Licenses -> Licenses()
        Page.Display -> StationDisplaySettings(model)
        Page.More, Page.Server, Page.About, Page.Appearance -> Settings(model)
    }
}

/** 首页显示当前连接，连接管理统一放在其他页。 */
@Composable
private fun Header(model: BoardModel, showBack: Boolean) {
    Row(Modifier.fillMaxWidth().padding(start = if (showBack) 4.dp else 20.dp, end = 10.dp, top = 10.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (showBack) IconButton(onClick = model::back) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "返回") }
        Column(Modifier.weight(1f)) {
            Text(if (model.page == Page.Tools) model.tool.label else model.page.label, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            if (model.page == Page.Home) {
                val connection = if (model.online) "已连接" else if (model.busy) "连接中" else "离线"
                val name = model.profile?.connection?.target?.name
                Hint(if (name == null || name == model.page.label) connection else "$name  ·  $connection")
            }
        }
        if (model.online && (model.page in mainPages && model.page != Page.More ||
                model.page in listOf(Page.Groups, Page.PrivateDetail, Page.Today, Page.Devices, Page.Incident, Page.Usage, Page.Detail))) {
            IconButton(onClick = model::refresh, enabled = !model.busy) { Icon(Icons.Outlined.Refresh, "刷新") }
        }
    }
}
