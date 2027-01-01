package app.lian.mobile

import app.lian.mobile.data.UsagePoint
import app.lian.mobile.ui.alertSummary
import app.lian.mobile.ui.commandConfirmation
import app.lian.mobile.ui.receptionDay
import app.lian.mobile.ui.usagePointValue
import java.time.Instant
import java.time.LocalDate
import org.junit.Assert.*
import org.junit.Test

/** 检查原生界面存在跨设备差异或容易混淆的显示状态。 */
class OverviewPresentationTest {
    /** 长服务器名不会把停止操作挤到文案末尾，未核对账号没有多余分隔符。 */
    @Test
    fun actionComesBeforeLongServerIdentity() {
        val server = "长".repeat(80)
        val message = commandConfirmation("停止机器人服务", server, "230165468")
        assertEquals("停止机器人服务", message.lineSequence().first())
        assertTrue(message.contains("$server · 230165468\n"))
        val offline = commandConfirmation("重启机器人服务", server, "")
        assertTrue(offline.startsWith("重启机器人服务\n$server\n"))
        assertFalse(offline.contains(" · "))
    }

    /** 服务器午夜按服务端时区归属，未知时区不借用手机日期。 */
    @Test
    fun serverCalendarAndUnsupportedZone() {
        val at = Instant.parse("2026-12-31T16:00:00Z").toEpochMilli()
        assertEquals("2027-01-01", receptionDay(at, "Asia/Shanghai"))
        assertEquals("2026-12-31", receptionDay(at, "UTC"))
        assertNull(receptionDay(at, "Etc/Unknown"))
    }

    /** 单独关闭系统渠道不会清除订阅，也不能在应用设置中显示成已开启。 */
    @Test
    fun subscribedAndSystemAllowedAreIndependent() {
        assertEquals("已关闭", alertSummary(false, false))
        assertEquals("已关闭", alertSummary(false, true))
        assertEquals("已订阅，系统通知已关闭", alertSummary(true, false))
        assertEquals("已开启", alertSummary(true, true))
    }

    /** 不可读、真实零、没有调用和部分可读四种记录不能混为一类。 */
    @Test
    fun distinguishUnreadableFromZeroUsage() {
        val date = LocalDate.of(2027, 1, 1)
        val empty = UsagePoint(date, date)
        val unreadable = empty.copy(requests = 1)
        val zero = unreadable.copy(readable = 1)
        val mixed = zero.copy(requests = 2, tokens = 23)
        assertEquals(0L, usagePointValue(empty, true))
        assertEquals(0L, usagePointValue(zero, true))
        assertNull(usagePointValue(unreadable, true))
        assertEquals(1L, usagePointValue(unreadable, false))
        assertEquals(23L, usagePointValue(mixed, true))
        assertEquals(2L, usagePointValue(mixed, false))
    }
}
