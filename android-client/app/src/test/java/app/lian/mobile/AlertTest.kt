package app.lian.mobile

import app.lian.mobile.alerts.*
import org.junit.Assert.*
import org.junit.Test

/** 服务端每次只返回尚未签收、仍需处理的异常。 */
class AlertTest {
    private val items = (1..7).map { Alert(it.toString(), "model", 2) }
    private val now = 7200000L

    /** 相同编号只投递一次，确认响应丢失时只补签收。 */
    @Test fun duplicateAndLostReceipt() {
        val plan = planAlerts(items + items, setOf("1"), emptyList(), now, false)
        assertEquals(listOf("1"), plan.retry)
        assertEquals(listOf("2","3","4"), plan.notifications.flatten().map { it.id })
        val retry = planAlerts(items.take(4), setOf("1","2","3","4"), listOf(now,now,now), now, true)
        assertTrue(retry.notifications.isEmpty())
        assertEquals(4, retry.retry.size)
    }

    /** 超过窗口后合并发送，已恢复或已知悉的编号从新查询中消失，不再通知。 */
    @Test fun recheckAndMerge() {
        val times = listOf(now-3600000L,now-2000L,now-1000L)
        assertTrue(planAlerts(items,emptySet(),times,now-1,true).notifications.isEmpty())
        val pending = items.drop(5)
        assertEquals(listOf(pending), planAlerts(pending,emptySet(),times,now,true).notifications)
        assertTrue(planAlerts(emptyList(),emptySet(),times,now,true).notifications.isEmpty())
    }
}
