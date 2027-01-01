package app.lian.mobile

import android.content.Context
import android.content.res.Configuration
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.FrameMetrics
import android.view.Window
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.lifecycle.ViewModelProvider
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.ceil
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

/** 使用空白调试包的真实 Activity。测试不提交配对材料，不扫描二维码，不启动更新。 */
class StationDisplayFlowTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    // --- 真机窗口帧指标 --- //

    /** 每次只监听当前动作所在窗口，回调中立即拷贝会被系统复用的帧时长。 */
    private fun measure(name: String, action: () -> Unit) {
        val window = ui.runOnIdle { ui.activity.window }
        val refresh = ui.runOnIdle { checkNotNull(window.decorView.display).refreshRate }
        val budget = 1_000_000_000.0 / refresh
        val thread = HandlerThread("StationFrameMetrics").apply { start() }
        val handler = Handler(thread.looper)
        val durations = ArrayList<Long>()
        var missed = 0
        val listener = Window.OnFrameMetricsAvailableListener { _, frame, dropped ->
            val time = frame.getMetric(FrameMetrics.TOTAL_DURATION)
            if (time > 0) durations.add(time)
            missed += dropped
        }
        ui.runOnIdle { window.addOnFrameMetricsAvailableListener(listener, handler) }
        try {
            action()
            ui.waitForIdle()
        } finally {
            ui.runOnUiThread { window.removeOnFrameMetricsAvailableListener(listener) }
            // 排空异步回调，避免把上一阶段的帧混入下一轮。模拟器性能只记录，不设成败阈值。
            val drained = CountDownLatch(1)
            handler.post { drained.countDown() }
            val complete = drained.await(3, TimeUnit.SECONDS)
            thread.quitSafely()
            thread.join(3000)
            if (!complete || thread.isAlive || durations.isEmpty()) {
                Log.w(TAG, "phase=$name no-complete-frame-sample")
            } else {
                durations.sort()
                val count = durations.size
                Log.i(TAG, String.format(Locale.ROOT,
                    "phase=%s frames=%d refreshHz=%.1f budgetMs=%.2f p50Ms=%.2f p95Ms=%.2f maxMs=%.2f slow=%d over2x=%d over50ms=%d droppedCallbacks=%d",
                    name, count, refresh, budget / 1e6, durations[(count - 1) / 2] / 1e6,
                    durations[ceil(count * .95).toInt() - 1] / 1e6, durations.last() / 1e6,
                    durations.count { it > budget }, durations.count { it > budget * 2 },
                    durations.count { it > 50_000_000L }, missed))
            }
        }
    }

    // --- 触摸、文字和滑块边界 --- //

    /** 先滚动到可见区，再触摸实际按钮中心，涵盖命中测试而非直接调用点击语义。 */
    private fun tap(label: String) {
        ui.onNodeWithText(label).performScrollTo().assertIsDisplayed().assertIsEnabled()
            .performTouchInput { click() }
        ui.waitForIdle()
    }

    /** 按顶栏返回，验证未提交的调整先由本页处理。 */
    private fun back() {
        ui.onNodeWithContentDescription("返回").assertIsDisplayed().performTouchInput { click() }
        ui.waitForIdle()
    }

    /** 检查真实文本布局和裁剪后的可见范围，不用固定字号或固定屏幕像素判定。 */
    private fun readable(label: String) {
        val node = ui.onNodeWithText(label, useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        val results = mutableListOf<TextLayoutResult>()
        node.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
        val text = results.single()
        val visible = node.fetchSemanticsNode().boundsInRoot
        val lines = 0 until text.lineCount
        val last = text.lineCount - 1
        val content = text.layoutInput.text.text
        val left = lines.minOf { text.getLineLeft(it) }
        val right = lines.maxOf { text.getLineRight(it) }
        val top = text.getLineTop(0)
        val bottom = text.getLineBottom(last)
        val end = text.getLineEnd(last, visibleEnd = true)
        val ellipsis = lines.any { text.isLineEllipsized(it) }
        val paragraph = text.multiParagraph
        val diagnostic = "label=$label size=${text.size} paragraph=${paragraph.width}x${paragraph.height} " +
            "lines=${text.lineCount} lineBounds=[$left,$top,$right,$bottom] end=$end/${content.length} " +
            "ellipsis=$ellipsis exceeded=${paragraph.didExceedMaxLines} overflow=${text.hasVisualOverflow} " +
            "widthOverflow=${text.didOverflowWidth} heightOverflow=${text.didOverflowHeight} " +
            "bounds=$visible visible=${visible.width}x${visible.height}"
        Log.i(TAG, diagnostic)
        // 行盒坐标为浮点，布局尺寸为整像素。仅容忍一个物理像素的取整，不忽略省略或丢字。
        val tolerance = 1f
        assertEquals(diagnostic, label, content)
        assertEquals(diagnostic, content.length, end)
        assertFalse(diagnostic, ellipsis || paragraph.didExceedMaxLines)
        assertTrue(diagnostic, left >= -tolerance && top >= -tolerance &&
            right <= text.size.width + tolerance && bottom <= text.size.height + tolerance)
        assertTrue(diagnostic, visible.width + tolerance >= text.size.width && visible.height + tolerance >= text.size.height)
    }

    /** 读取无障碍进度值，检查拖动、分档与再次进入后呈现的数值一致。 */
    private fun value(label: String, expected: Int) {
        val node = ui.onNodeWithContentDescription(label).fetchSemanticsNode()
        assertEquals(label, expected.toFloat(), node.config[SemanticsProperties.ProgressBarRangeInfo].current, .01f)
    }

    /** 同时记录语义尺寸、实际可见区域及进度，便于区分裁切和触摸命中问题。 */
    private fun sliderBounds(slider: SemanticsNodeInteraction, label: String, phase: String) {
        val node = slider.fetchSemanticsNode()
        val progress = node.config[SemanticsProperties.ProgressBarRangeInfo]
        Log.i(TAG, "slider=$label phase=$phase pos=${node.positionInRoot} size=${node.size} " +
            "bounds=${node.boundsInRoot} progress=${progress.current} range=${progress.range} steps=${progress.steps}")
    }

    /** 从可见轨道内部按下再拖至端点，避免把 Material 扩展的无障碍边框当作点击轨道。 */
    private fun endpoint(label: String, high: Boolean, expected: Int) {
        val slider = ui.onNodeWithContentDescription(label).performScrollTo().assertIsDisplayed()
        ui.waitForIdle()
        sliderBounds(slider, label, "before")
        val bounds = slider.fetchSemanticsNode().boundsInRoot
        val start = Offset(bounds.left + bounds.width * (if (high) .35f else .65f), bounds.center.y)
        val end = Offset(if (high) bounds.right - 3f else bounds.left + 3f, bounds.center.y)
        Log.i(TAG, "slider=$label swipe=$start->$end target=$expected")
        ui.onRoot().performTouchInput { swipe(start, end, 360) }
        ui.waitForIdle()
        sliderBounds(slider, label, "after")
        value(label, expected)
    }

    /** 对照当前页面的三个滑块值，避免只验证存储而漏掉界面状态。 */
    private fun expectSliders(display: StationDisplay) {
        value("界面大小", display.uiPercent)
        value("字体大小", display.fontPercent)
        value("左栏宽度", display.splitOffset)
    }

    /** 用触摸滑动真实滚动区域，先向上再向下，不触发外部链接。 */
    private fun scrollDetail() {
        ui.onRoot().performTouchInput {
            val top = Offset(width * .81f, height * .26f)
            val bottom = Offset(width * .81f, height * .77f)
            swipe(bottom, top, 280)
        }
        ui.waitForIdle()
        ui.onRoot().performTouchInput {
            swipe(Offset(width * .81f, height * .26f), Offset(width * .81f, height * .77f), 280)
        }
        ui.waitForIdle()
    }

    // --- 真实导航与显示偏好 --- //

    /** 用多行合成文本触发粘贴框内滚动，退出前不点击提交或任何外部链接。 */
    private fun browsePages() {
        tap("外观与主题")
        readable("终末地动态视差")
        tap(Page.Display.label)
        expectSliders(large)
        scrollDetail()
        back()
        back()
        tap("关于")
        scrollDetail()
        tap("许可与第三方组件")
        scrollDetail()
        readable("Okio · Apache 2.0")
        back()
        back()
        tap("手动输入配对")
        ui.onAllNodes(hasSetTextAction()).assertCountEquals(2)
        readable("检查服务器身份")
        ui.onNodeWithText("检查服务器身份").assertIsNotEnabled()
        back()
        tap("粘贴配对信息")
        ui.onNode(hasSetTextAction()).performTextReplacement("合成的滚动样本\n".repeat(80))
        scrollDetail()
        back()
        ui.onNodeWithText("扫码配对").assertExists()
    }

    /** 首次进入、三项应用、两种返回行为、热路径和恢复默认在一个独立进程内连续验证。 */
    @Test
    fun applyDiscardRestoreAndMeasure() {
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[BoardModel::class.java] }
        ui.waitUntil(15000) { !model.busy }
        assumeTrue("仅运行于空白调试安装", BuildConfig.DEBUG && model.page == Page.Welcome &&
            model.profile == null && !model.secureFileError)
        val prefs = ui.activity.getSharedPreferences("appearance", Context.MODE_PRIVATE)
        val originalTheme = model.appearance
        val originalDisplay = model.stationDisplay
        val missing = listOf("theme", "stationUiPercent", "stationFontPercent", "stationSplitOffset")
            .filterNot { prefs.contains(it) }
        try {
            ui.runOnIdle {
                model.saveStationDisplay(StationDisplay())
                model.chooseAppearance(Appearance.Endfield)
            }
            ui.waitUntil(15000) {
                ui.activity.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE &&
                    ui.onAllNodesWithText(Page.Display.label).fetchSemanticsNodes().isNotEmpty()
            }
            measure("first-display") {
                tap(Page.Display.label)
                expectSliders(StationDisplay())
                readable("效果预览")
            }
            measure("apply-large") {
                endpoint("界面大小", true, 115)
                endpoint("字体大小", true, 130)
                endpoint("左栏宽度", true, 10)
                assertEquals(StationDisplay(), model.stationDisplay)
                readable("应用设置")
                tap("应用设置")
                assertEquals(large, model.stationDisplay)
                assertEquals(115, prefs.getInt("stationUiPercent", -1))
                assertEquals(130, prefs.getInt("stationFontPercent", -1))
                assertEquals(10, prefs.getInt("stationSplitOffset", -1))
                back()
            }
            tap(Page.Display.label)
            expectSliders(large)
            for (label in listOf("界面大小", "字体大小", "左栏宽度", "+10 个百分点", "恢复默认", "已应用")) {
                readable(label)
            }
            endpoint("界面大小", false, 90)
            endpoint("字体大小", false, 85)
            endpoint("左栏宽度", false, -10)
            back()
            ui.onNodeWithText("放弃显示调整？").assertIsDisplayed()
            ui.onNodeWithText("取消").assertIsDisplayed().performTouchInput { click() }
            expectSliders(StationDisplay(90, 85, -10))
            ui.runOnIdle { ui.activity.onBackPressedDispatcher.onBackPressed() }
            ui.onNodeWithText("确认").assertIsDisplayed().performTouchInput { click() }
            ui.waitForIdle()
            assertEquals(Page.Welcome, model.page)
            assertEquals(large, model.stationDisplay)
            measure("first-settings-pairing") { browsePages() }
            measure("warm-settings-pairing-x3") { repeat(3) { browsePages() } }
            tap(Page.Display.label)
            tap("恢复默认")
            expectSliders(StationDisplay())
            assertEquals(large, model.stationDisplay)
            tap("应用设置")
            back()
            tap(Page.Display.label)
            expectSliders(StationDisplay())
            ui.onNodeWithText("已应用").assertIsNotEnabled()
            back()
        } finally {
            // 恢复本轮写入的四个偏好，原来不存在的键继续保持不存在。
            ui.runOnUiThread {
                if (model.page != Page.Welcome) model.navigate(Page.Welcome)
                model.saveStationDisplay(originalDisplay)
                model.chooseAppearance(originalTheme)
            }
            val restore = prefs.edit()
            missing.forEach { restore.remove(it) }
            assertTrue("未能恢复显示偏好", restore.commit())
        }
    }

    private companion object {
        const val TAG = "LianStationFrames"
        val large = StationDisplay(115, 130, 10)
    }
}
