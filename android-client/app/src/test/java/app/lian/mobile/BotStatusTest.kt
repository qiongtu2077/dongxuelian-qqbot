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

    // --- 在线昵称 --- //

    /** 只显示真实的字符串昵称，旧版回执和空值仍可正常读取 QQ 号。 */
    @Test fun nicknameFromVerifiedLogin() {
        val bot = status(true, "connected", "online")
        val evidence = bot.getJSONObject("evidence")
        assertEquals("", BotStatus(bot).onlineNickname)
        evidence.put("nickname", " 莲莲🌙 ")
        assertEquals("莲莲🌙", BotStatus(bot).onlineNickname)
        for (value in listOf(JSONObject.NULL, 123, "  ")) {
            evidence.put("nickname", value)
            assertEquals("", BotStatus(bot).onlineNickname)
            assertEquals("230165468", BotStatus(bot).onlineQq)
        }
    }

    /** 停机、断连、账号不一致或缺失时，即使回执中有昵称也不展示。 */
    @Test fun hideStaleNickname() {
        for (bot in listOf(status(false, "connected", "online"), status(true, "connecting", "online"),
            status(true, "connected", "mismatch"), status(true, "connected", "offline"),
            status(true, "connected", "online").apply { remove("qq") })) {
            bot.getJSONObject("evidence").put("nickname", "上次登录的账号")
            assertEquals("", BotStatus(bot).onlineNickname)
        }
    }
}
