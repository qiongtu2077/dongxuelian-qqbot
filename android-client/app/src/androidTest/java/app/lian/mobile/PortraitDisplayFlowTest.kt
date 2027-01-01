package app.lian.mobile

import android.content.Context
import android.content.res.Configuration
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

/** 在未配对调试安装的真实 Activity 中重复相同导航动作，不连接服务器或读写系统剪贴板。 */
class PortraitDisplayFlowTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    // --- 真实触摸与滚动 --- //

    /** 用手指点击实际热区，滚动到目标后再注入触摸事件。 */
    private fun tap(label: String) {
        ui.onNodeWithText(label).performScrollTo().assertIsDisplayed().assertIsEnabled().performTouchInput { click() }
        ui.waitForIdle()
    }

    /** 通过顶栏逐级返回，检查没有绕过真实页面栈。 */
    private fun backTo(model: BoardModel, page: Page) {
        ui.onNodeWithContentDescription("返回").assertIsDisplayed().performTouchInput { click() }
        ui.waitForIdle()
        assertEquals(page, model.page)
    }

    /** 分两次注入上下滑动，覆盖短屏列表和超出可见行数的多行输入框。 */
    private fun scrollBothWays(target: SemanticsNodeInteraction) {
        for (forward in listOf(true, false)) {
            target.performTouchInput {
                val high = Offset(center.x, height * .26f)
                val low = Offset(center.x, height * .75f)
                if (forward) swipe(low, high, 270) else swipe(high, low, 270)
            }
            ui.waitForIdle()
        }
    }

    // --- 首次访问和重复路径 --- //

    /** 各主题使用同样的页面顺序、输入长度和滚动幅度，避免把换肤本身计入热路径。 */
    private fun browse(model: BoardModel) {
        tap("关于")
        tap("查看来源")
        tap("许可与第三方组件")
        assertEquals(Page.Licenses, model.page)
        scrollBothWays(ui.onRoot())
        ui.onNodeWithText("Okio · Apache 2.0").performScrollTo().assertIsDisplayed()
        backTo(model, Page.About)
        backTo(model, Page.Welcome)
        tap("外观与主题")
        ui.onNodeWithText(model.appearance.text).performScrollTo().assertIsSelected()
        ui.onNodeWithText("终末地动态视差").performScrollTo().assertIsDisplayed()
        backTo(model, Page.Welcome)
        tap("手动输入配对")
        ui.onAllNodes(hasSetTextAction()).assertCountEquals(2)
        ui.onNodeWithText("检查服务器身份").performScrollTo().assertIsNotEnabled()
        backTo(model, Page.Welcome)
        tap("粘贴配对信息")
        // 只写入无法用于配对的合成文本。材料不提交，离开页面时由原表单清空。
        val field = ui.onNode(hasSetTextAction())
        field.performScrollTo().performTextReplacement("本地滚动样本\n".repeat(80))
        scrollBothWays(field.performScrollTo().assertIsDisplayed())
        backTo(model, Page.Welcome)
        ui.onNodeWithText("扫码配对").assertExists()
        assertNull(model.profile)
    }

    /** 对照四个主题的首轮与两轮热路径。只保留帧时间摘要，最后原样恢复主题偏好。 */
    @Test
    fun navigateAndMeasureFourThemes() {
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[BoardModel::class.java] }
        ui.waitUntil(15000) { !model.busy }
        assumeTrue("仅运行于空白调试安装", BuildConfig.DEBUG && model.page == Page.Welcome &&
            model.profile == null && !model.secureFileError)
        val prefs = ui.activity.getSharedPreferences("appearance", Context.MODE_PRIVATE)
        val original = model.appearance
        val hadTheme = prefs.contains("theme")
        try {
            if (original == Appearance.Endfield) ui.runOnIdle { model.chooseAppearance(Appearance.System) }
            ui.waitUntil(15000) {
                ui.activity.resources.configuration.orientation == Configuration.ORIENTATION_PORTRAIT &&
                    ui.onAllNodesWithText("外观与主题").fetchSemanticsNodes().isNotEmpty()
            }
            for (mode in listOf(Appearance.Lian, Appearance.System, Appearance.Light, Appearance.Dark)) {
                tap("外观与主题")
                tap(mode.text)
                // 莲莲主题切换时会自动回到欢迎页，其余选项仍停留在选择器中。
                if (model.page == Page.Appearance) backTo(model, Page.Welcome)
                assertEquals(mode, model.appearance)
                assertEquals(Page.Welcome, model.page)
                ui.measureWindowFrames(TAG, "${mode.name}-first-visit") { browse(model) }
                ui.measureWindowFrames(TAG, "${mode.name}-warm-x2") { repeat(2) { browse(model) } }
            }
        } finally {
            ui.runOnUiThread {
                if (model.page != Page.Welcome) model.navigate(Page.Welcome)
                model.chooseAppearance(original)
            }
            val restore = prefs.edit()
            if (!hadTheme) restore.remove("theme")
            assertTrue("原主题偏好未恢复", restore.commit())
        }
    }

    private companion object {
        const val TAG = "LianPortraitFrames"
    }
}
