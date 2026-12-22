package app.lian.mobile

import app.lian.mobile.data.BotStatus
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** 模拟状态接口，配置号始终存在，只有经核对的在线账号可以展示。 */
class BotStatusTest {
    /** 每种状态都保留相同配置，防止误用配置号或心跳尾号。 */
    private fun status(running: Boolean, adapter: String, account: String) = JSONObject()
        .put("running", running).put("qq", "230165468")
        .put("evidence", JSONObject().put("adapter", adapter).put("account", account).put("masked", "••••468"))

    /** 真实在线时显示完整号码，缺少配置时不猜测。 */
    @Test fun verifiedAccount() {
        val bot = status(true, "connected", "online")
        assertEquals("230165468", BotStatus(bot).onlineQq)
        bot.remove("qq")
        assertEquals("", BotStatus(bot).onlineQq)
    }

    /** 停机、协议断开、登录不匹配和回执缺失均无号码。 */
    @Test fun hideUnverifiedAccount() {
        assertEquals("", BotStatus(status(false, "connected", "online")).onlineQq)
        for (state in listOf("connecting", "offline", "unknown")) {
            assertEquals("", BotStatus(status(true, state, "online")).onlineQq)
        }
        for (state in listOf("offline", "mismatch", "unknown")) {
            assertEquals("", BotStatus(status(true, "connected", state)).onlineQq)
        }
        val bot = status(true, "connected", "online")
        bot.remove("evidence")
        assertEquals("", BotStatus(bot).onlineQq)
    }
}
