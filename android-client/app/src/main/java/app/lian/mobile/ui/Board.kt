package app.lian.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import app.lian.mobile.*

/** 原生页面框架与系统返回行为。登录前不展示任何受保护的页面入口。 */
@Composable
fun Board(model: BoardModel) {
    val page = model.page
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
    PortraitWorkspace(model)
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
