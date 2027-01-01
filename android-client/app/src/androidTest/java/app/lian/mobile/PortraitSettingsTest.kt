package app.lian.mobile

import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelProvider
import app.lian.mobile.data.UsagePeriod
import app.lian.mobile.data.UsagePoint
import app.lian.mobile.ui.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.time.LocalDate

/** 仅使用本地合成内容验证竖屏窄窗，不更改系统字号、屏幕方向、授权设备或订阅。 */
class PortraitSettingsTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val modes = listOf(Appearance.Lian, Appearance.System, Appearance.Light, Appearance.Dark)

    // --- 窄屏和文字断言 --- //

    /** 将真实窗口内的内容限定为 320dp 宽，逐页检查 130% 字体下的可达性。 */
    @Composable
    private fun CompactPhone(mode: Appearance, short: Boolean = false, content: @Composable () -> Unit) {
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val ratio = minOf(constraints.maxWidth / 320f, constraints.maxHeight / 640f)
            CompositionLocalProvider(LocalDensity provides Density(ratio, fontScale = 1.30f)) {
                BoardTheme(mode) {
                    Column(Modifier.size(320.dp, if (short) 250.dp else 640.dp)
                        .background(MaterialTheme.colorScheme.background).boardBackground(mode)
                        .verticalScroll(rememberScrollState()).padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
                }
            }
        }
    }

    /** 检查实际行盒，避免把 Compose 的整段可用宽度错认成文字溢出。 */
    private fun readable(label: String) {
        val node = ui.onNodeWithText(label, useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        val layouts = mutableListOf<TextLayoutResult>()
        node.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        val text = layouts.single()
        val visible = node.fetchSemanticsNode().boundsInRoot
        val lines = 0 until text.lineCount
        val end = text.getLineEnd(text.lineCount - 1, visibleEnd = true)
        // 居中排版时行首坐标并非零；比较真实行宽，并独立校验父容器裁切与省略。
        val widest = lines.maxOf { text.getLineRight(it) - text.getLineLeft(it) }
        val diagnostic = "$label size=${text.size} visible=$visible paragraph=${text.multiParagraph.width} " +
            "left=${text.getLineLeft(0)} right=${text.getLineRight(0)} widest=$widest lines=${text.lineCount} end=$end"
        assertEquals(diagnostic, label.length, end)
        assertFalse(diagnostic, text.multiParagraph.didExceedMaxLines || lines.any { text.isLineEllipsized(it) })
        assertTrue(diagnostic, widest <= text.size.width + 1f && text.size.width <= visible.width + 1f)
        assertTrue(diagnostic, text.getLineBottom(text.lineCount - 1) <= visible.height + 1f)
    }

    /** 只使用尚未配对的独立调试包，不读写任何线上资料。 */
    private fun blankModel(): BoardModel {
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[BoardModel::class.java] }
        ui.waitUntil(15000) { !model.busy }
        assumeTrue(BuildConfig.DEBUG && model.profile == null && model.page == Page.Welcome && !model.secureFileError)
        return model
    }

    // --- 登录前与本机设置 --- //

    /** 四套主题复用同一批入口，焦点进入手动配对后缩小窗口仍可修正错误。 */
    @Test
    fun pairingAndPreferencesAtLargeFont() {
        val model = blankModel()
        val mode = mutableStateOf(Appearance.Lian)
        val short = mutableStateOf(false)
        ui.runOnUiThread {
            ui.activity.setContent {
                CompactPhone(mode.value, short.value) {
                    key(model.page) { PageContent(model) }
                }
            }
        }
        for (appearance in modes) {
            ui.runOnIdle { mode.value = appearance }
            for (label in listOf("扫码配对", "粘贴配对信息", "手动输入配对")) readable(label)
            ui.onNodeWithText("外观与主题").performScrollTo().performClick()
            for (label in listOf("莲莲", "终末地", "跟随系统", "浅色", "深色", "终末地动态视差")) readable(label)
            ui.onNodeWithText(Page.Display.label).assertDoesNotExist()
            ui.runOnIdle { model.back() }
        }
        ui.onNodeWithText("手动输入配对").performScrollTo().performClick()
        val fields = ui.onAllNodes(hasSetTextAction())
        fields.assertCountEquals(2)
        fields[0].performScrollTo().performTextReplacement("https://example.invalid")
        ui.runOnIdle { short.value = true }
        fields[1].performScrollTo().performTextReplacement("x".repeat(101))
        ui.onNodeWithText("检查服务器身份").performScrollTo().assertIsNotEnabled()
        fields[1].performScrollTo().performTextReplacement("test-only")
        ui.onNodeWithText("检查服务器身份").performScrollTo().assertIsDisplayed().assertIsEnabled()
        ui.runOnIdle { short.value = false; model.back() }
        ui.onNodeWithText("关于").performScrollTo().performClick()
        readable("检查应用更新")
        ui.onNodeWithText("查看来源").performScrollTo().performClick()
        readable("收起来源")
        ui.onNodeWithText("许可与第三方组件").performScrollTo().performClick()
        readable("Okio · Apache 2.0")
        ui.runOnIdle { model.navigate(Page.More) }
        for (item in Tool.entries.filter { it != Tool.Account }) readable(item.label)
        ui.onNodeWithText("异常通知").performScrollTo().performClick()
        readable("系统通知设置")
        ui.onNodeWithText("开启异常通知").assertIsNotEnabled()
    }

    /** 账号、筛选器和图表用真实触摸切换，三十个密集区间可逐列查看。 */
    @Test
    fun identityChoicesAndChart() {
        val sample = "230165468"
        val selected = mutableIntStateOf(0)
        val first = LocalDate.of(2027, 1, 1)
        val points = List(30) { index ->
            val date = first.plusDays(index.toLong())
            UsagePoint(date, date, requests = 1, tokens = index.toLong(), readable = 1)
        }
        ui.runOnUiThread {
            ui.activity.setContent {
                CompactPhone(Appearance.Lian) {
                    PortraitIdentity("在线", "示例机器人", sample)
                    PortraitChoices(UsagePeriod.entries.map { it.label }, selected.intValue, enabled = true) { selected.intValue = it }
                    UsageChart(points, true)
                }
            }
        }
        readable(sample)
        for (period in UsagePeriod.entries) {
            readable(period.label)
            ui.onNodeWithText(period.label).performScrollTo().performTouchInput { click() }
            ui.runOnIdle { assertEquals(period.ordinal, selected.intValue) }
        }
        ui.onNodeWithContentDescription("下一时间段").performScrollTo().assertIsNotEnabled()
        ui.onNodeWithContentDescription("上一时间段").performScrollTo().performClick()
        ui.onNodeWithText("看 Token").performScrollTo().performClick()
        readable("2027-01-29")
        readable("28 Token")
        ui.onNodeWithContentDescription("下一时间段").performScrollTo().performClick()
        readable("29 Token")
    }

    /** 只对非本机且未撤销的行提供撤销入口，审计折叠后仍能展开和收起。 */
    @Test
    fun deviceListKeepsRevocationTargetsSeparate() {
        val model = blankModel()
        val devices = List(3) { index ->
            JSONObject().put("id", (index + 1).toString().repeat(64)).put("name", "合成设备 ${index + 1}")
                .put("lastSeen", 1000L).put("current", index == 0)
                .apply { if (index == 1) put("revokedAt", 2000L) }
        }
        val audits = List(6) { index ->
            JSONObject().put("at", 2000L).put("event", "合成操作 $index").put("ok", true)
        }
        ui.runOnUiThread {
            ui.activity.setContent {
                CompactPhone(Appearance.Dark) { PortraitDevices(model, devices, 10, audits) }
            }
        }
        readable("本机")
        ui.onAllNodesWithText("撤销此设备").assertCountEquals(1)
        ui.onNodeWithText("撤销此设备").assertIsNotEnabled()
        ui.onNodeWithText("合成操作 5 · 成功").assertDoesNotExist()
        ui.onNodeWithText("查看全部 6 条记录").performScrollTo().performClick()
        readable("合成操作 5 · 成功")
        ui.onNodeWithText("收起审计记录").performScrollTo().performClick()
        ui.onNodeWithText("合成操作 5 · 成功").assertDoesNotExist()
    }
}
