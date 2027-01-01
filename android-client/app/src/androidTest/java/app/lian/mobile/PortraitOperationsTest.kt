package app.lian.mobile

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import app.lian.mobile.data.GroupDraft
import app.lian.mobile.data.GroupOption
import app.lian.mobile.data.GroupProfile
import app.lian.mobile.data.ResourceSummary
import app.lian.mobile.data.Step
import app.lian.mobile.ui.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** 在 320dp、大字号和软键盘高度下验证实际竖屏操作组件，不登录或写入远程服务。 */
class PortraitOperationsTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    // --- 窄屏可读性检查 --- //

    /** 仅给测试内容注入屏宽和字体缩放，保留页面实际的外间距与滚动结构。 */
    @Composable
    private fun Phone(theme: Appearance, keyboard: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            val ratio = minOf(constraints.maxWidth / 320f, constraints.maxHeight / 610f)
            CompositionLocalProvider(LocalDensity provides Density(ratio, fontScale = 1.5f)) {
                BoardTheme(theme) {
                    Column(Modifier.size(320.dp, if (keyboard) 238.dp else 610.dp)
                        .verticalScroll(rememberScrollState()).padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
                }
            }
        }
    }

    /** 检查每个文字节点实际绘制了最后一个字，不能用存在性断言代替可见性。 */
    private fun readable(label: String) {
        val node = ui.onNodeWithText(label, useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        val layouts = mutableListOf<TextLayoutResult>()
        node.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        val layout = layouts.single()
        assertEquals(label.length, layout.getLineEnd(layout.lineCount - 1, visibleEnd = true))
        assertFalse(label, layout.multiParagraph.didExceedMaxLines)
        assertFalse(label, (0 until layout.lineCount).any { layout.isLineEllipsized(it) })
        assertTrue(label, node.fetchSemanticsNode().boundsInRoot.width + 1 >= layout.size.width)
    }

    // --- 受管服务与协议 --- //

    /** 非受管服务仍可扫码，只有服务器支持时才列出运行管理和协议切换动作。 */
    @Test
    fun managedServiceActions() {
        val model = ui.runOnIdle { ViewModelProvider(ui.activity)[BoardModel::class.java] }
        val managed = mutableStateOf(false)
        ui.runOnUiThread {
            ui.activity.setContent {
                Phone(Appearance.Light) {
                    val state = JSONObject().put("managed", managed.value).put("provider", "sl")
                    PortraitService(model, state, enabled = true)
                    Panel { ProtocolControls(model, state, enabled = true) }
                }
            }
        }
        val actions = listOf("启动机器人", "重启机器人", "停止机器人", "核对并连接账号", "切换至 NapCat", "重启当前协议")
        readable("扫码登录与协议确认")
        for (name in actions) ui.onNodeWithText(name).assertDoesNotExist()
        ui.runOnIdle { managed.value = true }
        for (name in actions) readable(name)
        ui.onNodeWithText("切换至 NapCat").assertIsEnabled()
    }

    // --- 群设置编辑 --- //

    /** 备注与两项概率保持输入顺序，整行开关可触摸，提交期间不能再改。 */
    @Test
    fun groupFormAtLargeType() {
        val profile = GroupProfile(GroupDraft("12345678901234567890", "", GroupOption.entries.associateWith { false },
            "", "", ""), listOf("默认人格"), "10", "2")
        val draft = mutableStateOf(profile.saved)
        val enabled = mutableStateOf(true)
        ui.runOnUiThread {
            ui.activity.setContent {
                Phone(Appearance.Lian, keyboard = true) {
                    GroupOptions(draft.value, profile, enabled.value) { draft.value = it }
                }
            }
        }
        val fields = ui.onAllNodes(hasSetTextAction())
        fields.assertCountEquals(3)
        fields[0].performScrollTo().performTextReplacement("隔离测试群")
        ui.onNodeWithText("主动回复").performScrollTo().assertIsDisplayed().performTouchInput { click() }
        fields[1].performScrollTo().performTextReplacement("0")
        fields[2].performScrollTo().performTextReplacement("12.5")
        readable("解除上限白名单")
        ui.runOnIdle {
            assertTrue(draft.value.flags.getValue(GroupOption.Random))
            assertEquals("隔离测试群", draft.value.name)
            assertEquals("0", draft.value.randomPercent)
            assertEquals("12.5", draft.value.voicePercent)
            enabled.value = false
        }
        ui.onNodeWithText("主动回复").assertIsNotEnabled()
    }

    // --- 主机指标和长任务记录 --- //

    /** 逐个主题检查四组硬件读数、任务失败说明和下钻按钮，不捕获任何敏感页面图像。 */
    @Test
    fun metricsAndTaskDetails() {
        val theme = mutableStateOf(Appearance.System)
        val sample = ResourceSummary(1536, 4096, 0, "small",
            JSONObject("""{"cpu":{"percent":0},"disk":{"filesystem":{"usedPercent":100,"availableMb":0}}}"""), emptyList())
        val task = JSONObject().put("id", "fixture-only").put("kind", "daily_report").put("status", "failed")
            .put("error", "测试任务失败。\n".repeat(50)).put("requeueReason", "等待可用资源")
        var opened = 0
        ui.runOnUiThread {
            ui.activity.setContent {
                Phone(theme.value) {
                    ResourceGauges(sample)
                    PortraitTaskRow(task, "失败", true) { opened++ }
                    PortraitTraceStep(Step(1, "接收消息", "测试步骤".repeat(9), "message.received", ""), 0, true, false)
                }
            }
        }
        for (value in listOf(Appearance.System, Appearance.Light, Appearance.Dark, Appearance.Lian)) {
            ui.runOnIdle { theme.value = value }
            for (name in listOf("已用内存", "可用内存", "处理器占比", "磁盘使用", "查看关联消息", "接收消息")) readable(name)
        }
        ui.onNodeWithText("查看原因").performScrollTo().assertIsDisplayed().performTouchInput { click() }
        ui.onNodeWithText("等待可用资源").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("关闭").assertIsDisplayed().performTouchInput { click() }
        ui.runOnIdle { assertEquals(0, opened) }
        ui.onNodeWithText("查看关联消息").performScrollTo().performTouchInput { click() }
        ui.runOnIdle { assertEquals(1, opened) }
    }
}
