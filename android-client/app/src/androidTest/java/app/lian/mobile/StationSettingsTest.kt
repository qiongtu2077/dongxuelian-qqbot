package app.lian.mobile

import android.content.ActivityNotFoundException
import android.content.ContextWrapper
import android.content.Intent
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelProvider
import app.lian.mobile.data.UsagePoint
import app.lian.mobile.ui.*
import app.lian.mobile.update.Release
import java.net.URI
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

/** 仅在测试宿主注入横屏尺寸和显示偏好，不修改设备旋转、系统字号或本机主题。 */
class StationSettingsTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    // --- 横屏测试容器 --- //

    /** 统一按 840 × 380 布局，压缩可见高度模拟软键盘出现后的剩余窗口。 */
    @Composable
    private fun StationViewport(short: Boolean, content: @Composable () -> Unit) {
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val ratio = minOf(constraints.maxWidth / 840f, constraints.maxHeight / 380f)
            CompositionLocalProvider(LocalDensity provides Density(ratio, fontScale = 1f)) {
                Box(Modifier.size(840.dp, if (short) 146.dp else 380.dp)) {
                    BoardTheme(Appearance.Endfield) {
                        StationScale(StationDisplay(115, 130, 10)) { content() }
                    }
                }
            }
        }
    }

    /** 相邻功能区必须分栏显示，避免大字号时两栏在同一位置重叠。 */
    private fun assertSeparate(left: String, right: String) {
        val first = ui.onNodeWithText(left).assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        val second = ui.onNodeWithText(right).assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue("两栏应从左至右排列", first.right < second.left)
    }

    // --- 登录前的导航与键盘 --- //

    /** 测试合成输入的可达性，不执行配对、网络请求、二维码扫描或真实安装。 */
    @Test
    fun unpairedPagesRemainReachable() {
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[BoardModel::class.java] }
        ui.waitUntil(15000) { !model.busy }
        assumeTrue("仅在未配对的隔离安装运行", model.profile == null && !model.secureFileError)
        val short = mutableStateOf(false)
        ui.runOnUiThread {
            ui.activity.setContent {
                StationViewport(short.value) {
                    when (model.page) {
                        Page.Welcome -> Welcome(model)
                        Page.Manual, Page.Paste -> PairForm(model)
                        Page.Licenses -> Licenses()
                        Page.Appearance, Page.About -> Settings(model)
                        else -> error("测试进入了未授权的页面")
                    }
                }
            }
        }
        assertSeparate("LIANBOARD", "扫码配对")
        ui.onNodeWithText("外观与主题").performScrollTo().performClick()
        ui.onNodeWithText("主题预览").assertIsDisplayed()
        ui.onNodeWithText("终末地").performScrollTo().assertIsEnabled()
        ui.onNodeWithText("终末地动态视差").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("跟随系统").performScrollTo().assertIsDisplayed()
        ui.runOnIdle { model.back() }
        ui.onNodeWithText("关于").performScrollTo().performClick()
        assertSeparate("LIANBOARD", "应用更新")
        ui.onNodeWithText("检查应用更新").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("许可与第三方组件").performScrollTo().performClick()
        assertSeparate("项目许可", "第三方组件")
        ui.onNodeWithText("Okio · Apache 2.0").performScrollTo().assertIsDisplayed()
        ui.runOnIdle { model.back(); model.back() }
        ui.onNodeWithText("手动输入配对").performScrollTo().performClick()
        ui.onNodeWithText("检查服务器身份").assertIsNotEnabled()
        val fields = ui.onAllNodes(hasSetTextAction())
        fields.assertCountEquals(2)
        fields[0].performTextReplacement("https://example.invalid")
        ui.runOnIdle { short.value = true }
        fields[1].performScrollTo().performTextReplacement("test-only")
        ui.onNodeWithText("检查服务器身份").performScrollTo().assertIsDisplayed().assertIsEnabled()
        // 有合法旧值时粘贴超长内容，不允许用户误提交旧值。改至边界时提示应消失。
        fields[1].performScrollTo().performTextReplacement("b".repeat(101))
        ui.onNodeWithText("一次性配对码不能超过 100 个字符").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("检查服务器身份").assertIsNotEnabled()
        fields[1].performScrollTo().performTextReplacement("b".repeat(100))
        ui.onNodeWithText("一次性配对码不能超过 100 个字符").assertDoesNotExist()
        ui.onNodeWithText("检查服务器身份").assertIsEnabled()
        fields[0].performScrollTo().performTextReplacement("a".repeat(4097))
        ui.onNodeWithText("服务器地址不能超过 4096 个字符").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("检查服务器身份").assertIsNotEnabled()
        fields[0].performScrollTo().performTextReplacement("https://example.invalid")
        ui.onNodeWithText("检查服务器身份").assertIsEnabled()
        ui.runOnIdle { short.value = false; model.back() }
        ui.onNodeWithText("粘贴配对信息").performScrollTo().performClick()
        ui.onNode(hasSetTextAction()).performTextReplacement("测试材料".repeat(250))
        ui.onNodeWithText("检查服务器身份").performScrollTo().assertIsDisplayed().assertIsEnabled()
        ui.onNode(hasSetTextAction()).performScrollTo().performTextReplacement("x".repeat(4097))
        ui.onNodeWithText("完整配对信息不能超过 4096 个字符").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("检查服务器身份").assertIsNotEnabled()
        ui.onNode(hasSetTextAction()).performScrollTo().performTextReplacement("x".repeat(4096))
        ui.onNodeWithText("完整配对信息不能超过 4096 个字符").assertDoesNotExist()
        ui.onNodeWithText("检查服务器身份").assertIsEnabled()
    }

    /** 在大小两种栏宽下逐组比对全部 64 位，实测行数应与预先分组的换行数一致。 */
    @Test
    fun certificateKeepsAllGroupsInNarrowAndWideColumns() {
        val pin = "0123456789abcdef".repeat(4)
        val width = mutableStateOf(128.dp)
        ui.runOnUiThread {
            ui.activity.setContent {
                StationViewport(false) {
                    StationScroll { Box(Modifier.width(width.value)) { CertificateFingerprint(pin) } }
                }
            }
        }
        var narrowLines = 0
        for (size in listOf(128.dp, 520.dp)) {
            ui.runOnIdle { width.value = size }
            val node = ui.onNodeWithText("0123", substring = true, useUnmergedTree = true)
            val grouped = node.fetchSemanticsNode().config[SemanticsProperties.Text].single().text
            assertEquals(pin.uppercase(), grouped.filterNot { it.isWhitespace() })
            assertTrue(grouped.split(' ', '\n').all { it.length == 4 })
            val layouts = mutableListOf<TextLayoutResult>()
            node.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
            assertEquals(grouped.lines().size, layouts.single().lineCount)
            if (size == 128.dp) narrowLines = grouped.lines().size
            else assertTrue(grouped.lines().size < narrowLines)
        }
    }

    // --- 更新及敏感确认 --- //

    /** 长说明与滚动正文不能遮住操作，关闭和确认分别只调用对应回调。 */
    @Test
    fun longDialogsKeepActionsVisible() {
        val release = Release(22, "2.0.2", "2026-12-22", "模拟更新说明。\n".repeat(60),
            23_800_000, "0".repeat(64), URI("https://example.invalid/LianBoard.apk"))
        val update = mutableStateOf(true)
        val progress = mutableStateOf<Int?>(null)
        var accepted = 0
        var cancelled = 0
        ui.runOnUiThread {
            ui.activity.setContent {
                BoardTheme(Appearance.Endfield) {
                    StationScale(StationDisplay(115, 130, 10)) {
                        if (update.value) {
                            UpdatePrompt(release, true, progress.value, false, "",
                                onSettings = { error("不应打开系统设置") },
                                onConfirm = { progress.value = 37 }, onDismiss = { update.value = false })
                        } else {
                            StationConfirmDialog("确认执行操作？", "隔离测试说明。\n".repeat(80),
                                onDismiss = { cancelled++ }, onConfirm = { accepted++ })
                        }
                    }
                }
            }
        }
        ui.onNodeWithText("下载并安装").assertIsDisplayed().performClick()
        ui.onNodeWithText("正在下载 37%").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("取消下载").assertIsDisplayed().performClick()
        ui.onNodeWithText("取消").assertIsDisplayed().performClick()
        ui.runOnIdle { assertEquals(1, cancelled); assertEquals(0, accepted) }
        ui.onNodeWithText("确认").assertIsDisplayed().performClick()
        ui.runOnIdle { assertEquals(1, accepted) }
    }

    // --- 公开链接和图表辅助说明 --- //

    /** 隔离外部 Intent，确认设备没有浏览器时出现完整网址和可操作的复制入口。 */
    @Test
    fun linkFallbackExposesCopyAction() {
        val url = "https://example.invalid/updates"
        val browserless = object : ContextWrapper(ui.activity) {
            /** 模拟没有安装浏览器的设备，不向系统或网络发送请求。 */
            override fun startActivity(intent: Intent) {
                throw ActivityNotFoundException()
            }
        }
        ui.runOnUiThread {
            ui.activity.setContent {
                StationViewport(false) {
                    CompositionLocalProvider(LocalContext provides browserless) {
                        StationScroll { ReleaseLink("模拟发行页", url) }
                    }
                }
            }
        }
        ui.onNodeWithText("模拟发行页").performClick()
        ui.onNodeWithText(url).performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("复制网址").performScrollTo().assertIsDisplayed().assertHasClickAction()
    }

    /** 同一图表的朗读、图例和已知零值应共同区分没有 Token 读数的日期。 */
    @Test
    fun tokenChartAnnouncesMissingReadings() {
        val first = LocalDate.of(2027, 1, 1)
        val points = List(3) { index ->
            val day = first.plusDays(index.toLong())
            UsagePoint(day, day, 1, if (index == 0) 23 else 0, if (index == 1) 0 else 1)
        }
        ui.runOnUiThread {
            ui.activity.setContent {
                StationViewport(false) { StationScroll { UsageChart(points, readable = true) } }
            }
        }
        ui.onNodeWithText("看 Token").performScrollTo().performClick()
        ui.onNodeWithContentDescription("Token，每 1 天一列，从早到晚 23, 不可读, 0").assertExists()
        ui.onNodeWithText("× 表示 Token 不可读，横线表示零用量。").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("2027-01-03  ·  0 Token").assertExists()
    }
}
