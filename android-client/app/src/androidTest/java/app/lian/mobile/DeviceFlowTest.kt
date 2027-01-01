package app.lian.mobile

import android.app.Activity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import java.util.concurrent.atomic.AtomicReference
import android.app.Notification
import android.app.NotificationManager
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkInfo
import app.lian.mobile.alerts.Alerts
import app.lian.mobile.alerts.AlertWorker
import app.lian.mobile.data.Section
import app.lian.mobile.ui.localTime
import java.util.concurrent.TimeUnit
import android.app.Instrumentation
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.platform.app.InstrumentationRegistry
import app.lian.mobile.auth.displayPin
import com.google.zxing.BinaryBitmap
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import com.journeyapps.barcodescanner.CaptureActivity
import java.util.Base64
import java.io.File
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** 由 tools/device-flow.cjs 分进程调度，同一临时实例完成持久化、断网、换证和撤销。 */
class DeviceFlowTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val fixture by lazy {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        JSONObject(File(context.filesDir, "fixture.json").readText())
    }

    // --- UI 操作与观察 --- //

    /** 只等待页面工作完成，失败时不在日志中输出任何配对材料。 */
    private fun settled(): BoardModel {
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[BoardModel::class.java] }
        ui.waitUntil(25000) { !model.busy && !model.homeLoading }
        ui.waitForIdle()
        return model
    }

    /** 通过语义按钮操作，保持与触屏用户相同的校验。 */
    private fun click(label: String) {
        val element = ui.onNodeWithText(label)
        // 窄屏和放大字号时，先把纵向滚动区域中的目标移动到可见位置。
        if (ui.onAllNodes(hasText(label) and hasAnyAncestor(hasScrollAction())).fetchSemanticsNodes().isNotEmpty()) {
            element.performScrollTo()
            ui.waitForIdle()
        }
        element.assertIsDisplayed().performClick()
        ui.waitForIdle()
    }

    /** 只保存合成实例的非敏感页面，配对、指纹和日志页面不截图。 */
    private fun snapshot(name: String) {
        val model = settled()
        check(model.page in listOf(Page.Welcome, Page.Home, Page.Resources, Page.Control) && model.prompt == null)
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val bitmap = ui.onRoot().captureToImage().asAndroidBitmap()
        File(context.filesDir, "ui-$name.png").outputStream().use { stream ->
            assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream))
        }
    }

    /** 仅在受信夹具的指纹与界面完全一致时继续。 */
    private fun confirmPin() {
        val model = settled()
        assertEquals(model.notice, Page.Verify, model.page)
        assertEquals(fixture.getString("fingerprint"), model.candidate?.pin)
        ui.onNodeWithText(displayPin(fixture.getString("fingerprint").take(8))).assertExists()
        val label = if (model.profile == null) "确认绑定" else "确认并重新登录"
        ui.onNodeWithText(label).assertIsNotEnabled()
        click("我已核对完整指纹，确认一致")
        click(label)
        checkHome()
    }

    /** 确认是刚读取的真实状态且当前会话已登录。 */
    private fun checkHome() {
        val model = settled()
        assertEquals(model.notice, Page.Home, model.page)
        assertTrue(model.notice, model.online)
        assertNotNull(model.notice, model.profile?.snapshot)
        assertEquals(false, model.profile?.connection?.pending)
    }

    // --- 首次配对与恢复 --- //

    /** 最低客户端版本过高时停在输入页，不提交一次性码与设备信息。 */
    @Test fun clientUpgrade() {
        assertEquals(Page.Welcome, settled().page)
        click("手动输入配对")
        val fields = ui.onAllNodes(hasSetTextAction())
        fields[0].performTextInput(fixture.getString("address"))
        fields[1].performTextInput(fixture.getString("code"))
        click("检查服务器身份")
        val model = settled()
        assertEquals(Page.Manual, model.page)
        assertEquals("请先升级莲莲控制台客户端", model.notice)
        assertNull(model.profile)
        assertNull(model.candidate)
    }

    /** 登录成功但服务端缺少状态接口时，只能查看原快照，不能据此写入。 */
    @Test fun serverUpgrade() {
        val model = settled()
        assertEquals(Page.Home, model.page)
        assertEquals("服务端缺少当前功能，请升级控制台", model.notice)
        assertFalse(model.online)
        assertNotNull(model.profile?.snapshot)
        click("控制")
        ui.onNodeWithText("开启维护模式").assertIsNotEnabled()
    }

    /** 错指纹不得进入核对或发送配对请求，随后走两字段手输。 */
    @Test fun bind() {
        val model = settled()
        assertEquals(Page.Welcome, model.page)
        snapshot("start")
        click("关于")
        ui.onNodeWithText(BuildConfig.VERSION_NAME).assertExists()
        ui.onNodeWithText("检查应用更新").assertExists()
        ui.onNodeWithContentDescription("返回").performClick()
        val wrong = JSONObject(fixture.toString()).put("fingerprint", "0".repeat(64))
        click("粘贴配对信息")
        ui.onNode(hasSetTextAction()).performTextInput(wrong.toString())
        click("检查服务器身份")
        val warning = settled().notice
        assertTrue("错指纹应被明确拒绝，实际页 ${model.page}，提示 $warning", warning.contains("指纹不一致"))
        ui.onNodeWithContentDescription("返回").performClick()
        click("手动输入配对")
        val fields = ui.onAllNodes(hasSetTextAction())
        fields[0].performTextInput(fixture.getString("address") + "/dashboard/")
        fields[1].performTextInput(fixture.getString("code"))
        click("检查服务器身份")
        confirmPin()
    }

    // --- 工具集成 --- //

    /** 在当前 Activity 内寻找已渲染的工具，不能用外部浏览器代替。 */
    private fun panel(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) panel(view.getChildAt(i))?.let { return it }
        return null
    }

    /** 等待真实面板挂载，只允许脚本传回布尔值。 */
    private fun checkPanel(expression: String, section: String) {
        val result = AtomicReference<String>()
        repeat(80) {
            ui.runOnUiThread {
                panel(ui.activity.window.decorView)?.evaluateJavascript("Boolean($expression)") { result.set(it) }
            }
            Thread.sleep(150)
            if (result.get() == "true") return
        }
        fail("工具未完成加载或提交 $section")
    }

    /** 用真实触摸建立可返回的同文档记录，WebView 会跳过不经用户手势插入的历史。 */
    private fun verifyToolHistory(model: BoardModel) {
        val center = ui.runOnIdle {
            val web = checkNotNull(panel(ui.activity.window.decorView))
            web.evaluateJavascript("""
                const next=document.createElement('button')
                next.id='fixture-detail'
                next.textContent='打开测试详情'
                next.style.cssText='position:fixed;inset:30%;z-index:10000'
                next.onclick=()=>{history.pushState(null,'','#fixture-account-detail');next.remove()}
                document.body.appendChild(next)
            """.trimIndent(), null)
            val point = IntArray(2)
            web.getLocationInWindow(point)
            androidx.compose.ui.geometry.Offset(point[0] + web.width / 2f, point[1] + web.height / 2f)
        }
        checkPanel("document.querySelector('#fixture-detail')", "account-button")
        val root = ui.onRoot().fetchSemanticsNode().boundsInWindow
        ui.onRoot().performTouchInput { click(center - root.topLeft) }
        checkPanel("location.hash === '#fixture-account-detail'", "account-history")
        ui.runOnIdle { assertTrue(checkNotNull(panel(ui.activity.window.decorView)).canGoBack()) }
        ui.onNodeWithContentDescription("返回").assertIsDisplayed().performClick()
        checkPanel("location.hash === '' && window.desktopOK", "account-back")
        assertEquals(Page.Tools, model.page)
    }

    /** 逐个打开真实内嵌工具，双向检查样式隔离与布局宽度。 */
    private fun verifyToolWindows(model: BoardModel, station: Boolean) {
        for (tool in Tool.entries) {
            ui.runOnIdle { model.openTool(tool) }
            ui.waitForIdle()
            assertEquals(Page.Tools,model.page)
            ui.runOnUiThread { assertNotNull(panel(ui.activity.window.decorView)) }
            val selector = if (tool == Tool.Workspace) ".workspace textarea" else "main[data-tool='${tool.section}']"
            val css = "getComputedStyle(document.documentElement)"
            val layout = if (station) {
                """$css.getPropertyValue('--station-ui').trim() === '1.1' &&
                    $css.getPropertyValue('--station-split').trim() === '-5%' &&
                    $css.getPropertyValue('--accent').trim() === '#ffdf21' &&
                    $css.getPropertyValue('--portrait-gap').trim() === ''"""
            } else {
                """$css.getPropertyValue('--station-ui').trim() === '' &&
                    $css.getPropertyValue('--portrait-gap').trim() !== '' &&
                    ['light', 'clear-water', 'lianlian'].includes(document.documentElement.dataset.theme)"""
            }
            checkPanel("""document.querySelector("$selector") && $layout &&
                document.documentElement.scrollWidth <= innerWidth + 1 &&
                document.querySelector("$selector").getBoundingClientRect().width > 0""", "${model.appearance}-${tool.section}")
            if (tool == Tool.Workspace) {
                checkPanel("""document.querySelectorAll('#agent-navigation button').length === 13 &&
                    document.querySelector('#agent-navigation button').offsetHeight >= 40 &&
                    !document.querySelector('.top-actions a[href="/dashboard/"]')?.offsetWidth""", "agent-navigation")
            }
            // 隔离策略只写一次，避免重复提交影响后续场景对设备上限的预期。
            if (tool == Tool.Security && station) {
                ui.runOnUiThread {
                    panel(ui.activity.window.decorView)!!.evaluateJavascript("""
                        fetch('/dashboard/api/mobile/policy',{method:'PUT',body:JSON.stringify({maxDevices:7})})
                          .then(r=>r.json()).then(r=>window.saved=r.ok)
                    """.trimIndent(),null)
                }
                checkPanel("window.saved","settings-save")
            }
            if (tool == Tool.Account && station) {
                ui.runOnUiThread {
                    panel(ui.activity.window.decorView)!!.evaluateJavascript("""
                        const frame=document.createElement('iframe')
                        frame.id='fixture-desktop'
                        frame.src='/dashboard/sl-desktop/'
                        document.body.appendChild(frame)
                    """.trimIndent(),null)
                }
                checkPanel("""window.desktopOK && ['--station-ui','--portrait-gap'].every(name =>
                    getComputedStyle(document.querySelector('#fixture-desktop').contentDocument.documentElement)
                        .getPropertyValue(name).trim() === '')""", "desktop")
                verifyToolHistory(model)
            }
            ui.onNodeWithContentDescription("返回").assertIsDisplayed().performClick()
            checkHome()
        }
    }

    /** 依次验证竖屏和终末地 WebView，退出时恢复进场前的主题、显示设置和未创建过的偏好键。 */
    @Test fun embeddedTools() {
        checkHome()
        val model = settled()
        val theme = model.appearance
        val display = model.stationDisplay
        val prefs = ui.activity.getSharedPreferences("appearance", android.content.Context.MODE_PRIVATE)
        val absent = listOf("theme", "stationUiPercent", "stationFontPercent", "stationSplitOffset")
            .filterNot { prefs.contains(it) }
        try {
            if (theme == Appearance.Endfield) {
                ui.runOnIdle { model.chooseAppearance(Appearance.Lian) }
                ui.waitUntil(15000) {
                    ui.activity.resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_PORTRAIT
                }
                checkHome()
            }
            verifyToolWindows(model, station = false)
            ui.runOnIdle {
                model.saveStationDisplay(StationDisplay(uiPercent = 110, fontPercent = 105, splitOffset = -5))
                model.chooseAppearance(Appearance.Endfield)
            }
            ui.waitUntil(15000) {
                ui.activity.resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE
            }
            checkHome()
            verifyToolWindows(model, station = true)
        } finally {
            ui.runOnUiThread {
                if (model.page == Page.Tools) model.back()
                model.saveStationDisplay(display)
                model.chooseAppearance(theme)
            }
            val restore = prefs.edit()
            absent.forEach { restore.remove(it) }
            assertTrue("工具检查后未能恢复界面偏好", restore.commit())
        }
    }

    /** 重启后经原设备签名登录，检查五个栏目、直接访问及跨页返回。 */
    @Test fun resumeAndNavigate() {
        checkHome()
        ui.onNodeWithText("230165468").assertExists()
        // 首页保留按指标查看日志的入口，不再平铺菜单和连接设置。
        ui.onNodeWithContentDescription("服务器连接").assertDoesNotExist()
        for (label in listOf("快捷操作", "群聊与私聊", "模型配置", "消息追踪")) {
            ui.onNodeWithText(label).assertDoesNotExist()
        }
        snapshot("home")
        click("运行详情")
        ui.onNodeWithText("数据时间").assertExists()
        click("收起运行详情")
        click("控制")
        settled()
        ui.onNodeWithText("群聊与私聊").assertExists()
        ui.onNodeWithText("230165468").assertExists()
        ui.onNodeWithText("开启维护模式").assertIsEnabled()
        snapshot("control")
        click("资源")
        val resourcePage = settled()
        assertNotNull(resourcePage.notice, resourcePage.resources)
        for (label in listOf("已用内存","处理器占比","可用内存","磁盘使用")) ui.onNodeWithText(label).assertExists()
        snapshot("resources")
        click("日志")
        assertNull(settled().prompt)
        val model = settled()
        assertTrue(model.notice, model.traces?.lines?.isNotEmpty() == true)
        ui.onAllNodesWithText("测试群")[0].performScrollTo().performClick()
        assertTrue(settled().steps.isNotEmpty())
        ui.onNodeWithContentDescription("返回").performClick()
        assertEquals(Page.Logs, settled().page)
        click("其他")
        ui.onNodeWithText("群聊与私聊").assertDoesNotExist()
        ui.onNodeWithText("应用更新").assertDoesNotExist()
        ui.onNodeWithText("模型与接口").assertExists()
        click("关于与更新")
        ui.onNodeWithText("检查应用更新").assertExists()
        ui.onNodeWithContentDescription("返回").performClick()
        click("外观与主题")
        click("浅色")
        assertEquals(Appearance.Light, settled().appearance)
        click("深色")
        assertEquals(Appearance.Dark, settled().appearance)
        click("跟随系统")
        ui.onNodeWithContentDescription("返回").performClick()
        click("服务器连接")
        click("修改地址")
        ui.onNode(hasSetTextAction()).performTextReplacement(fixture.getString("alternate"))
        click("检查服务器身份")
        checkHome()
        assertEquals(fixture.getString("alternate"), settled().profile?.connection?.target?.origin)
    }

    // --- 主题、群聊和私聊 --- //

    /** 用仪器注入鼠标移动，验证整个按钮层的实际坐标与触摸命中。 */
    @OptIn(ExperimentalTestApi::class)
    private fun stationClicks() {
        val root = ui.onRoot()
        val resource = ui.onNodeWithText("主机资源")
        val start = resource.fetchSemanticsNode().boundsInRoot.center.x
        root.performMouseInput { moveTo(centerRight - androidx.compose.ui.geometry.Offset(5f, 0f)) }
        ui.waitForIdle()
        ui.waitUntil(3000) { resource.fetchSemanticsNode().boundsInRoot.center.x > start + 1f }
        resource.performTouchInput { click() }
        assertEquals(Page.Resources, settled().page)
        ui.onNodeWithContentDescription("返回").performClick()
        checkHome()

        // 点击左上倾斜按钮右上角凸出的部分，覆盖旧矩形命中区域之外的可见面板。
        val console = ui.onNodeWithText("终端控制").fetchSemanticsNode().boundsInRoot
        root.performTouchInput {
            click(androidx.compose.ui.geometry.Offset(console.right - console.width * .115f, console.top + console.height * .16f))
        }
        assertEquals(Page.Control, settled().page)
        ui.onNodeWithContentDescription("返回").performClick()
        checkHome()

        // 两侧菜单、账号和底部金色按钮分别进行真实触摸命中测试。
        for ((label, destination) in listOf("群聊与私聊" to Page.Groups, "其他设置" to Page.More,
            "莲莲测试号" to Page.Today, "今日接收" to Page.Today, "今日概览" to Page.Today, "模型用量" to Page.Usage)) {
            val item = ui.onNodeWithText(label)
            // 双向滚动容器用真实滑动，验证拖动没有被视差监听拦截。
            if (label == "其他设置" && ui.onAllNodes(hasScrollAction()).fetchSemanticsNodes().isNotEmpty()) {
                val startX = item.fetchSemanticsNode().boundsInRoot.center.x
                root.performTouchInput { swipeLeft() }
                ui.waitForIdle()
                assertTrue(item.fetchSemanticsNode().boundsInRoot.center.x < startX)
            }
            item.assertIsDisplayed().performTouchInput { click() }
            assertEquals(label, destination, settled().page)
            ui.onNodeWithContentDescription("返回").performClick()
            checkHome()
        }
    }

    /** 真正切换屏幕方向后检查四个区域，并从横屏入口切回竖屏。 */
    @Test fun themeModes() {
        checkHome()
        click("其他")
        click("外观与主题")
        click("莲莲")
        checkHome()
        snapshot("blossom")
        click("其他")
        click("外观与主题")
        if (!settled().stationMotion) click("终末地动态视差")
        click("终末地动态视差")
        assertFalse(settled().stationMotion)
        val prefs = ui.activity.getSharedPreferences("appearance", android.content.Context.MODE_PRIVATE)
        assertFalse(prefs.getBoolean("stationMotion", true))
        click("终末地动态视差")
        assertTrue(settled().stationMotion)
        assertTrue(prefs.getBoolean("stationMotion", false))
        val model = settled()
        click("终末地")
        ui.waitUntil(15000) {
            ui.activity.resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE
        }
        // 驱动刻意挂起第一次资源采样。在读数回来前触摸外观入口，再回到首页接收同一份采样。
        ui.waitUntil(5000) { model.homeLoading && !model.busy }
        assertNull(model.homeResources)
        ui.onNodeWithContentDescription("外观与主题").performTouchInput { click() }
        ui.waitUntil(2000) { model.page == Page.Appearance }
        assertTrue(model.homeLoading)
        assertFalse(model.busy)
        ui.onNodeWithContentDescription("返回").performClick()
        checkHome()
        assertEquals(Appearance.Endfield, settled().appearance)
        assertNotNull(settled().homeResources)
        assertFalse(model.homeResources!!.data.has("workers"))
        assertFalse(model.homeResources!!.data.getJSONObject("disk").has("entries"))
        ui.onNodeWithText("62.5%").assertIsDisplayed()
        // 两个计数入口等高并排，不能因数字宽度或各自的旋转中心出现高低差。
        val queue = ui.onNodeWithText("排队任务").assertIsDisplayed().assertHasClickAction().fetchSemanticsNode().boundsInRoot
        val received = ui.onNodeWithText("今日接收").assertIsDisplayed().assertHasClickAction().fetchSemanticsNode().boundsInRoot
        assertEquals(queue.center.y, received.center.y, 1f)
        assertEquals(queue.width, received.width, 1f)
        assertTrue(queue.right < received.left)
        snapshot("station")
        for (label in listOf("终端控制", "主机资源", "模型接口", "莲莲测试号", "230165468")) {
            ui.onNodeWithText(label).assertIsDisplayed()
        }
        stationClicks()
    }

    // --- 横屏原生面板 --- //

    /** 通过可见返回键退出，检查切换详情没有额外叠加一层返回记录。 */
    private fun stationBackTo(expected: Page) {
        ui.onNodeWithContentDescription("返回").assertIsDisplayed().performClick()
        assertEquals(expected, settled().page)
    }

    /** 仅在独立临时实例上验证四入口、两次横向切换和草稿丢弃，不执行管理命令。 */
    @Test
    fun stationOperations() {
        checkHome()
        val model = settled()
        assertEquals(Appearance.Endfield, model.appearance)
        click("终端控制")
        assertEquals(Page.Control, settled().page)
        ui.onNodeWithText("服务控制").assertIsDisplayed()
        ui.onNodeWithText("群聊与私聊").assertDoesNotExist()
        snapshot("station-control")
        ui.onNode(hasSetTextAction()).performScrollTo().performTextReplacement("42")
        click("协议与账号")
        ui.onNodeWithText("扫码登录与协议确认").performScrollTo().assertIsDisplayed()
        click("服务控制")
        ui.onNode(hasSetTextAction() and hasText("42")).assertExists()
        ui.onNodeWithText("应用频率").assertIsEnabled()
        stationBackTo(Page.Home)

        click("群聊与私聊")
        assertEquals(Page.Groups, settled().page)
        click("10001")
        assertEquals("10001", settled().groupDetail?.saved?.id)
        click("主动回复")
        ui.onNodeWithText("未保存").assertExists()
        val split = ui.onAllNodesWithText("10002").fetchSemanticsNodes().isNotEmpty()
        if (split) {
            click("10002")
            ui.onNodeWithText("放弃未保存的修改？").assertIsDisplayed()
            click("取消")
            assertEquals("10001", settled().groupDetail?.saved?.id)
        }
        ui.onNodeWithContentDescription("返回").performClick()
        ui.onNodeWithText("放弃未保存的修改？").assertIsDisplayed()
        click("取消")
        if (split) click("10002") else ui.onNodeWithContentDescription("返回").performClick()
        click("确认")
        if (!split) {
            assertEquals(Page.Groups, settled().page)
            click("10002")
        }
        assertEquals("10002", settled().groupDetail?.saved?.id)
        click("人格与回复概率")
        ui.onNodeWithText("随机语音概率").assertExists()
        val savedProbability = checkNotNull(model.groupDetail).saved.randomPercent
        ui.onAllNodes(hasSetTextAction())[0].performScrollTo().performTextReplacement("101")
        click("功能开关")
        ui.onNodeWithText("保存群设置").assertIsNotEnabled()
        ui.onNodeWithText("主动回复基础概率须为 0 至 100，或留空。").assertExists()
        click("去修正")
        ui.onNode(hasSetTextAction() and hasText("101")).performScrollTo().performTextReplacement(savedProbability)
        ui.onNodeWithText("未保存").assertDoesNotExist()
        stationBackTo(Page.Groups)
        click("私聊详细设置")
        assertEquals(Page.PrivateDetail, settled().page)
        ui.onNodeWithText("私聊提取 JM").assertExists()
        stationBackTo(Page.Groups)
        stationBackTo(Page.Home)

        click("日志中心")
        assertEquals(Page.Logs, settled().page)
        val lines = checkNotNull(model.traces).lines
        // 输入不应立即发起查询，详情返回后保留当前的未应用筛选草稿。
        ui.onAllNodes(hasSetTextAction())[0].performScrollTo().performTextReplacement("10001")
        assertFalse(model.query.filters.containsKey("channelId"))
        // 同一夹具频道内有多条日志，按频道、时间和唯一状态定位真实可点击行。
        val unique = lines.filter { line -> lines.count { it.status == line.status } == 1 }.take(2)
        assertEquals(2, unique.size)
        unique.forEach { line ->
            if (!split && model.page == Page.Detail) stationBackTo(Page.Logs)
            ui.onNode(hasClickAction() and hasText(line.channel) and hasText(localTime(line.time)) and hasText(line.status))
                .performScrollTo().performClick()
            assertEquals(Page.Detail, settled().page)
            assertEquals(line.id, model.selected?.id)
            ui.onNodeWithText("处理时间线").performScrollTo().assertIsDisplayed()
        }
        stationBackTo(Page.Logs)
        ui.onNode(hasSetTextAction() and hasText("10001")).assertExists()
        for (section in listOf(Section.Activity, Section.Incidents, Section.Raw, Section.Messages)) {
            click(section.label)
            assertNotNull(settled().traces)
            assertEquals(section, model.query.section)
            if (section == Section.Incidents) {
                // 夹具的队列拒绝和送达未知是两个独立异常，均可按其真实编号查询关联消息。
                val originalQuery = model.query
                val rows = checkNotNull(model.traces).result.getJSONArray("items")
                val events = List(rows.length()) { rows.getJSONObject(it) }
                val first = events.single { it.getString("title") == "消息队列已满" }
                val second = events.single { it.getString("title") == "回复送达结果未知" }
                val firstId = first.getString("id")
                assertNotEquals(firstId, second.getString("id"))
                click(first.getString("title"))
                assertEquals(firstId, checkNotNull(settled().incident).getJSONObject("item").getString("id"))
                // 现有样本只涉及一个群。接口允许回读空的第二页，用它区分恢复原页与重置到第一页。
                ui.runOnIdle { model.incidentPage(2) }
                val evidence = checkNotNull(settled().incident)
                assertEquals(2, evidence.getInt("page"))
                assertEquals(0, evidence.getJSONArray("items").length())
                click("查看关联消息 · ${first.getInt("traceCount")}")
                assertEquals(Page.Logs, settled().page)
                assertEquals(firstId, model.query.filters["incident"])
                assertTrue(checkNotNull(model.traces).lines.isNotEmpty())
                click(Section.Incidents.label)
                assertEquals(Section.Incidents, settled().query.section)
                click(second.getString("title"))
                assertEquals(second.getString("id"), checkNotNull(settled().incident).getJSONObject("item").getString("id"))
                stationBackTo(Page.Logs)
                stationBackTo(Page.Incident)
                val restored = checkNotNull(model.incident)
                assertEquals(firstId, restored.getJSONObject("item").getString("id"))
                assertEquals(evidence.getInt("page"), restored.getInt("page"))
                assertEquals(originalQuery, model.query)
                ui.onNodeWithText("上一页").performScrollTo().assertIsEnabled()
                stationBackTo(Page.Logs)
                assertEquals(originalQuery, model.query)
            }
        }
        stationBackTo(Page.Home)

        click("资源中心")
        assertEquals(Page.Resources, settled().page)
        ui.onNodeWithText("主机资源").assertIsDisplayed()
        val config = ui.activity.resources.configuration
        if (config.screenHeightDp >= 360 && config.fontScale <= 1f && model.stationDisplay == StationDisplay()) {
            ui.onNodeWithText("CPU 占用").assertIsDisplayed()
        }
        if (split) ui.onNodeWithText("运行与限制").assertIsDisplayed()
        snapshot("station-resources")
        ui.onNodeWithText("运行与限制").performScrollTo().assertIsDisplayed()
        click("模型用量")
        assertNotNull(settled().usage)
        stationBackTo(Page.Resources)
        stationBackTo(Page.Home)
    }

    /** 冷启动的身份核验尚未结束时可操作本地设置，登录回执不能盖掉用户所在页面。 */
    @Test fun stationColdStart() {
        ui.waitUntil(10000) {
            ui.activity.resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE &&
                ui.onAllNodesWithContentDescription("外观与主题").fetchSemanticsNodes().isNotEmpty()
        }
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[BoardModel::class.java] }
        assertTrue(model.busy)
        assertFalse(model.online)
        ui.onNodeWithContentDescription("外观与主题").performTouchInput { click() }
        ui.waitUntil(1500) { model.page == Page.Appearance }
        assertTrue(model.busy)
        ui.onNodeWithText("终末地").assertIsEnabled()
        // 让回环服务端放行已核验的状态响应，随后检查页面没有被登录回执覆盖。
        File(ui.activity.filesDir, "station-cold-ready").writeText("ready")
        assertEquals(Page.Appearance, settled().page)
        assertTrue(model.online)
        click("莲莲")
        ui.waitUntil(15000) {
            ui.activity.resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_PORTRAIT
        }
        checkHome()
        click("其他")
        click("外观与主题")
        click("跟随系统")
        assertEquals(Appearance.System, settled().appearance)
    }

    /** 在独立设备会话验证新增、详情保存回读、移除和私聊授权增删。 */
    @Test fun channelSettings() {
        checkHome()
        click("控制")
        settled()
        click("群聊与私聊")
        val model = settled()
        ui.onNode(hasSetTextAction()).performTextReplacement("679001")
        click("添加群")
        click("确认")
        settled()
        assertFalse(model.controls!!.getJSONObject("policy").getJSONObject("groups").getBoolean("679001"))
        click("详细设置")
        settled()
        assertNotNull(model.notice, model.groupDetail)
        val fields = ui.onAllNodes(hasSetTextAction())
        fields[0].performTextReplacement("隔离群")
        // 竖屏标题栏和系统返回都由编辑器先检查草稿。取消后仍可继续修改和保存。
        ui.onNodeWithContentDescription("返回").assertIsDisplayed().performTouchInput { click() }
        ui.onNodeWithText("离开将放弃本群未保存的设置。").assertIsDisplayed()
        click("取消")
        ui.onNode(hasSetTextAction() and hasText("隔离群")).assertExists()
        click("主动回复")
        fields[1].performScrollTo().performTextReplacement("0")
        fields[2].performScrollTo().performTextReplacement("12.5")
        click("保存群设置")
        click("确认")
        assertEquals(model.notice, Page.Groups, settled().page)
        click("详细设置")
        val saved = checkNotNull(settled().groupDetail).saved
        assertEquals("隔离群", saved.name)
        assertEquals("0", saved.randomPercent)
        assertEquals("12.5", saved.voicePercent)
        assertTrue(saved.flags.getValue(app.lian.mobile.data.GroupOption.Random))
        click("移出管理列表")
        click("确认")
        assertFalse(settled().controls!!.getJSONObject("policy").getJSONObject("groups").has("679001"))
        click("私聊详细设置")
        settled()
        assertEquals(emptyList<String>(), model.privateAccounts)
        ui.onNode(hasSetTextAction()).performTextReplacement("12000345")
        click("添加账号")
        click("确认")
        assertEquals(listOf("12000345"), settled().privateAccounts)
        // 全局开关走设备控制命令，往返切换后专项名单仍应存在。
        val original = model.controls!!.getJSONObject("policy").getBoolean("privateEnabled")
        for (enabled in listOf(!original, original)) {
            click(if (enabled) "开启私聊" else "关闭私聊")
            click("确认")
            assertEquals(enabled, settled().controls!!.getJSONObject("policy").getBoolean("privateEnabled"))
        }
        ui.onNodeWithContentDescription("返回").performClick()
        settled()
        click("私聊详细设置")
        assertEquals(listOf("12000345"), settled().privateAccounts)
        click("移除")
        click("确认")
        assertEquals(emptyList<String>(), settled().privateAccounts)
    }

    // --- 原生页面与异常提醒 --- //

    /** 在隔离服务上对照统计、日志、控制回执和授权页面。 */
    @Test fun consoleFlow() {
        checkHome()
        assertNull(settled().prompt)
        val model = settled()
        assertNotNull(model.notice, model.dashboard)
        val today = model.dashboard!!.today.getJSONObject("today")
        click("确认回复")
        assertEquals(today.getInt("replied"), settled().traces!!.result.getInt("total"))
        ui.onNodeWithContentDescription("返回").performClick()
        assertEquals(Page.Home,settled().page)
        click("日志")
        settled()
        // 对照网页接口测试的同一组预期说明，普通跳过默认隐藏，筛选后才加入。
        click("组合筛选")
        click("包含普通跳过")
        click("应用筛选")
        val labels = fixture.getJSONArray("traceLabels")
        val lines = checkNotNull(settled().traces).lines
        assertEquals(labels.length(), lines.size)
        for (index in 0 until labels.length()) {
            val expected = labels.getJSONArray(index)
            val line = lines.single { it.id == (index + 1).toString(16).padStart(32, '0') }
            assertEquals(expected.getString(0), line.status)
            assertEquals(expected.getString(1), line.reason)
            ui.onNodeWithText(line.reason).assertExists()
        }
        // 从实际记录进入详情，验证技术编号只在展开后出现，返回仍沿用原查询。
        val displayed = lines.first { line -> lines.count { it.reason == line.reason } == 1 }
        val filtered = model.query
        ui.onNodeWithText(displayed.reason).performScrollTo().assertIsDisplayed().performTouchInput { click() }
        assertEquals(Page.Detail, settled().page)
        ui.onNodeWithText(displayed.id).assertDoesNotExist()
        ui.onNodeWithText("技术详情").performScrollTo().assertIsDisplayed().performTouchInput { click() }
        ui.onNodeWithText(displayed.id).performScrollTo().assertIsDisplayed()
        click("收起技术详情")
        ui.onNodeWithContentDescription("返回").performTouchInput { click() }
        assertEquals(Page.Logs, settled().page)
        assertEquals(filtered, model.query)
        for (section in listOf(Section.Incidents, Section.Activity, Section.Raw)) {
            click(section.label)
            assertNotNull(model.notice, settled().traces)
            assertEquals(section, model.query.section)
            click("组合筛选")
            if (section == Section.Raw) {
                // 初始查询没有筛选条件，清除未提交的草稿后不能残留选中状态。
                click("仅错误")
                ui.onNodeWithText("仅错误").assertIsSelected()
                click("清除条件")
                assertTrue(settled().query.filters.isEmpty())
                click("组合筛选")
                ui.onNodeWithText("仅错误").assertIsNotSelected()
            }
            click("应用筛选")
            assertNotNull(model.notice, settled().traces)
        }
        click("控制")
        assertNotNull(model.notice, settled().controls)
        val originalRate = checkNotNull(model.controls).getInt("maxPerMinute")
        val rate = ui.onNode(hasSetTextAction())
        rate.performScrollTo().performTextReplacement("0")
        ui.onNodeWithText("应用频率").assertIsNotEnabled()
        rate.performTextReplacement(if (originalRate == 42) "41" else "42")
        ui.onNodeWithText("应用频率").performScrollTo().assertIsEnabled().performTouchInput { click() }
        assertEquals(Prompt.Command, settled().prompt)
        click("取消")
        assertEquals(originalRate, checkNotNull(settled().controls).getInt("maxPerMinute"))
        rate.performScrollTo().performTextReplacement(originalRate.toString())
        ui.onNodeWithText("应用频率").assertIsNotEnabled()
        ui.runOnUiThread {
            val window = ui.activity.window
            androidx.core.view.WindowInsetsControllerCompat(window, window.decorView)
                .hide(androidx.core.view.WindowInsetsCompat.Type.ime())
        }
        for (enable in listOf(true,false)) {
            click(if (enable) "开启维护模式" else "关闭维护模式")
            assertEquals(Prompt.Command, settled().prompt)
            ui.onNodeWithText(" · 230165468\n", substring = true).assertExists()
            click("确认")
            assertEquals(model.notice, enable, settled().profile!!.snapshot!!.maintenance)
            assertEquals("confirmed",model.controls!!.getJSONObject("operation").getString("state"))
        }
        click("群聊与私聊")
        assertNotNull(settled().controls)
        ui.onNodeWithContentDescription("返回").performClick()
        click("资源")
        settled()
        click("模型用量")
        assertNotNull(model.notice, settled().usage)
        // 确认周期选择会改变真实查询的汇总，不仅改变按钮高亮。
        for ((label,count) in listOf("7 天" to 7,"今日" to 1,"14 天" to 14,"30 天" to 30,"全部" to 45)) {
            if (count != 7) click(label)
            val usage = checkNotNull(settled().usage)
            assertEquals(count, usage.getJSONObject("summary").getInt("requests"))
            assertEquals(count, usage.getJSONArray("days").length())
        }
        ui.onNodeWithContentDescription("返回").performClick()
        click("其他")
        click("授权设备")
        assertNotNull(model.notice, settled().devices)
    }

    /** 控制已受理但连接断开时，只允许按原操作编号续查，禁止重发。 */
    @Test fun controlRecovery() {
        checkHome()
        click("控制")
        val model = settled()
        ui.onNodeWithText("230165468").assertDoesNotExist()
        assertNotNull(model.controls)
        assertNull(model.prompt)
        click("开启维护模式")
        click("确认")
        assertFalse(settled().online)
        val id=model.operationId
        assertTrue(id.isNotEmpty())
        click("重新连接")
        checkHome()
        click("控制")
        settled()
        assertNull(model.prompt)
        val result=model.controls!!.getJSONObject("operation")
        assertEquals(id,result.getString("id"))
        assertEquals("confirmed",result.getString("state"))
        click("关闭维护模式")
        click("确认")
        assertFalse(settled().profile!!.snapshot!!.maintenance)
    }

    /** 拒绝系统权限时不能消费服务端提醒。 */
    @Test fun denied() {
        checkHome()
        val model = settled()
        ui.runOnIdle { model.setAlerts(true) }
        assertFalse(settled().alertsEnabled)
        assertTrue(model.notice.contains("通知权限"))
    }

    /** 同一设备先执行真实后台任务，再经过前台轮询和通知点击，验证限频和重新鉴权。 */
    @Test fun notifications() {
        checkHome()
        val model = settled()
        val context = ui.activity.applicationContext
        val manager = context.getSystemService(NotificationManager::class.java)
        val work = WorkManager.getInstance(context)
        // 用短延迟模拟调度推迟，等待期内前台刷新和通知都必须保持静默。
        val job = OneTimeWorkRequestBuilder<AlertWorker>().setInitialDelay(2, TimeUnit.SECONDS).build()
        Alerts.enable(context, model.profile!!.connection)
        assertTrue(Alerts.enabled(context, model.profile!!.connection))
        // 仅缩短测试调度等待时间，真实执行联网、设备签名、通知与签收。
        ui.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED)
        try {
            assertFalse(Alerts.foreground)
            InstrumentationRegistry.getInstrumentation().runOnMainSync {
                model.tick()
                assertFalse(model.busy)
            }
            work.enqueue(job).result.get(10,TimeUnit.SECONDS)
            assertTrue(manager.activeNotifications.isEmpty())
            ui.waitUntil(20000) { work.getWorkInfoById(job.id).get()?.state?.isFinished == true }
            assertEquals(WorkInfo.State.SUCCEEDED, work.getWorkInfoById(job.id).get()!!.state)
            ui.waitUntil(5000) { manager.activeNotifications.isNotEmpty() }
        } finally {
            ui.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
        }
        // Android 自动生成的分组摘要不属于业务提醒。
        val first = manager.activeNotifications.filter { it.id == 1 }
        assertTrue(first.size in 1..3)
        for (entry in first) {
            val note = entry.notification
            assertEquals(Notification.VISIBILITY_SECRET,note.visibility)
            assertTrue(note.extras.getString(Notification.EXTRA_TITLE)!!.matches(Regex("(服务|协议|模型|配置|消息|资源|媒体)异常")))
            assertTrue(note.extras.getString(Notification.EXTRA_TEXT)!!.matches(Regex("仍需处理 · 共 [0-9]+ 次")))
        }
        settled()
        ui.runOnIdle { model.setAlerts(true) }
        assertTrue(settled().alertsEnabled)
        assertEquals(first.map { it.tag }.toSet(),manager.activeNotifications.filter { it.id == 1 }.map { it.tag }.toSet())
        val entry = first.first()
        entry.notification.contentIntent.send()
        ui.waitUntil(15000) { model.page == Page.Incident }
        assertNull(settled().prompt)
        assertEquals(entry.tag, settled().incident!!.getJSONObject("item").getString("id"))
        click("标记知悉 · 所有设备")
        assertTrue(settled().incident!!.getJSONObject("item").getBoolean("known"))
        ui.waitUntil(5000) { manager.activeNotifications.none { it.tag == entry.tag } }
    }

    /** 非当前实例不换服、不暴露原设备密钥，也不破坏旧连接。 */
    @Test fun rejectOtherServer() {
        checkHome()
        val previous = settled().profile!!.connection
        click("其他")
        click("服务器连接")
        click("修改地址")
        ui.onNode(hasSetTextAction()).performTextReplacement(fixture.getString("address"))
        click("检查服务器身份")
        val model = settled()
        assertTrue(model.notice.contains("实例已变化"))
        assertEquals(previous, model.profile!!.connection)
        assertEquals(Page.Address, model.page)
    }

    /** 断链后仅显示时间戳快照，维护按钮不可用。 */
    @Test fun offline() {
        val model = settled()
        assertFalse(model.online)
        assertNotNull(model.profile?.snapshot)
        click("控制")
        ui.onNodeWithText("开启维护模式").assertIsNotEnabled()
        snapshot("offline")
    }

    /** 在已恢复的入口核对替换的临时证书，再完成解绑。 */
    @Test fun rotateAndUnbind() {
        assertFalse(settled().online)
        confirmPin()
        click("其他")
        click("服务器连接")
        click("解除本机绑定")
        click("确认")
        assertEquals(Page.Welcome, settled().page)
        assertNull(settled().profile)
        assertNotificationsCleared()
    }

    /** 粘贴使用扫码入口同一份完整载荷。 */
    @Test fun paste() {
        assertEquals(Page.Welcome, settled().page)
        click("粘贴配对信息")
        ui.onNode(hasSetTextAction()).performTextInput(fixture.toString())
        click("检查服务器身份")
        confirmPin()
        val model = settled()
        click("其他")
        click("异常通知")
        click("开启异常通知")
        assertTrue(model.notice,settled().alertsEnabled)
        val manager=ui.activity.getSystemService(NotificationManager::class.java)
        ui.waitUntil(5000) { manager.activeNotifications.any { it.id==1 } }
    }

    /** 用网页编码器的真实像素做本地解码，只替代相机取景结果，走完整的扫码回调及指纹确认。 */
    @Test fun scanAndRecover() {
        val model = settled()
        assertEquals(Page.Welcome, model.page)
        val png = Base64.getDecoder().decode(fixture.getString("qr"))
        val image = BitmapFactory.decodeByteArray(png, 0, png.size)
        val pixels = IntArray(image.width * image.height)
        image.getPixels(pixels, 0, image.width, 0, 0, image.width, image.height)
        val source = RGBLuminanceSource(image.width, image.height, pixels)
        val text = QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source))).text
        assertTrue(JSONObject(text).getString("code") == fixture.getString("code"))
        val result = Intent().putExtra("SCAN_RESULT", text).putExtra("SCAN_RESULT_FORMAT", "QR_CODE")
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val monitor = instrumentation.addMonitor(CaptureActivity::class.java.name,
            Instrumentation.ActivityResult(Activity.RESULT_OK, result), true)
        try {
            click("扫码配对")
            ui.waitUntil(15000) { model.page == Page.Verify || model.notice.isNotEmpty() }
            assertEquals(1, monitor.hits)
            assertEquals(Page.Verify, settled().page)
            assertEquals(fixture.getString("fingerprint"), model.candidate?.pin)
            click("我已核对完整指纹，确认一致")
            click("确认绑定")
            // 服务端已登记但此测试故意断开回包，客户端必须保留同一把密钥。
            assertTrue(settled().profile?.connection?.pending == true)
            assertFalse(model.online)
            click("重新连接")
            checkHome()
        } finally {
            instrumentation.removeMonitor(monitor)
        }
    }

    /** 在一次前台会话内模拟网络切换，断网时不可写，恢复后只自动刷新读取。 */
    @Test fun networkRecovery() {
        checkHome()
        // 此时配置号已存在，但没有在线心跳，首页不得展示号码。
        ui.onNodeWithText("230165468").assertDoesNotExist()
        val model = settled()
        val previous = model.profile!!.connection.deviceId
        ui.runOnIdle { model.networkUnavailable() }
        ui.onNodeWithText("230165468").assertDoesNotExist()
        click("控制")
        ui.onNodeWithText("开启维护模式").assertIsNotEnabled()
        ui.runOnIdle { model.foreground() }
        checkHome()
        assertEquals(previous, model.profile!!.connection.deviceId)
    }

    /** 解绑与撤销都必须移除通知及周期任务。 */
    private fun assertNotificationsCleared() {
        val context = ui.activity.applicationContext
        ui.waitUntil(5000) {
            context.getSystemService(NotificationManager::class.java).activeNotifications.isEmpty() &&
                WorkManager.getInstance(context).getWorkInfosForUniqueWork("lian-incidents-poll").get().all { it.state.isFinished }
        }
    }

    /** 已撤销的密钥不能重建会话，同时清除旧缓存。 */
    @Test fun revoked() {
        val model = settled()
        assertEquals(Page.Welcome, model.page)
        assertNull(model.profile)
        assertFalse(model.online)
        assertTrue(model.notice.contains("撤销"))
        assertNotificationsCleared()
    }
}
