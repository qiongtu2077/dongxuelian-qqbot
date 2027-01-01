package app.lian.mobile

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import app.lian.mobile.ui.BoardTheme
import app.lian.mobile.ui.StationScale
import app.lian.mobile.ui.StationTaskRow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** 在大字号下检查任务详情；只传入合成记录和本地计数器，不请求任务服务。 */
class StationTaskTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    /** 长错误保留完整内容，关闭不触发跳转，查看关联消息只触发一次。 */
    @Test
    fun longFailureDetails() {
        val task = JSONObject().put("id", "fixture-task-1").put("kind", "daily_report").put("step", "准备日报")
            .put("error", "示例任务失败说明。\n".repeat(72)).put("requeueReason", "等待空闲资源")
        var opened = 0
        ui.runOnUiThread {
            ui.activity.setContent {
                BoardTheme(Appearance.Endfield) {
                    StationScale(StationDisplay(115, 130, 10)) {
                        Box(Modifier.width(288.dp)) {
                            StationTaskRow(task, "失败", true) { opened++ }
                        }
                    }
                }
            }
        }
        ui.onNodeWithText("查看原因").assertIsDisplayed().performClick()
        ui.onNodeWithText("失败原因").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("等待空闲资源").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("关闭").assertIsDisplayed().performClick()
        ui.runOnIdle { assertEquals(0, opened) }
        ui.onNodeWithText("查看原因").performClick()
        ui.onNodeWithText("查看关联消息").assertIsDisplayed().performClick()
        ui.runOnIdle { assertEquals(1, opened) }
    }
}
