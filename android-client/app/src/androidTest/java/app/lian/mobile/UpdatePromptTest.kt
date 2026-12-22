package app.lian.mobile

import androidx.activity.compose.setContent
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.lian.mobile.ui.UpdatePrompt
import app.lian.mobile.update.Release
import java.net.URI
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** 模拟授权状态变化，不更改模拟器的安装来源设置。 */
class UpdatePromptTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    /** 设置返回不触发下载，下载和校验有可见状态，撤回权限后保留已校验的包。 */
    @Test fun permissionThenExplicitDownload() {
        val release = Release(22,"2.0.2","2026-12-22","模拟更新",
            23_800_000,"0".repeat(64),URI("https://example.invalid/LianBoard.apk"))
        val allowed = mutableStateOf(false)
        val progress = mutableStateOf<Int?>(null)
        val ready = mutableStateOf(false)
        val installing = mutableStateOf(false)
        var settings = 0
        var confirms = 0
        ui.runOnUiThread {
            ui.activity.setContent {
                UpdatePrompt(release, allowed.value, progress.value, ready.value, "",
                    installing = installing.value, onSettings = { settings++ }, onConfirm = { confirms++ }, onDismiss = {})
            }
        }
        ui.onNodeWithText("去开启权限").performClick()
        ui.onNodeWithText("下载并安装").assertDoesNotExist()
        ui.runOnIdle { assertEquals(1,settings); allowed.value = true }
        ui.onNodeWithText("下载并安装").assertIsDisplayed()
        ui.runOnIdle { assertEquals(0,confirms) }
        ui.onNodeWithText("下载并安装").performClick()
        ui.runOnIdle { assertEquals(1,confirms); progress.value = 37 }
        ui.onNodeWithText("正在下载 37%").assertExists()
        ui.onNodeWithText("取消下载").assertIsDisplayed()
        ui.runOnIdle { progress.value = 100 }
        ui.onNodeWithText("正在核验安装包").assertExists()
        ui.runOnIdle { progress.value = null; ready.value = true; allowed.value = false }
        ui.onNodeWithText("去开启权限").assertIsDisplayed()
        ui.runOnIdle { allowed.value = true }
        ui.onNodeWithText("安装更新").assertIsDisplayed()
        ui.runOnIdle { assertEquals(1,confirms); installing.value = true }
        ui.onNodeWithText("正在安装",substring = true).assertExists()
        ui.onNodeWithText("安装更新").assertDoesNotExist()
        ui.onNodeWithText("稍后更新").assertDoesNotExist()
    }
}
