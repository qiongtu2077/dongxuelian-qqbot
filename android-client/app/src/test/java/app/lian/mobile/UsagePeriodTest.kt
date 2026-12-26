package app.lian.mobile

import app.lian.mobile.data.UsagePeriod
import app.lian.mobile.data.usageTrend
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

/** 覆盖北京时间日界线、全部历史、间断记录和长区间。 */
class UsagePeriodTest {
    /** 在 UTC 仍为前一天时，所有固定周期按北京时间跨年查询并且包含当天。 */
    @Test fun dateRanges() {
        val now = Instant.parse("2026-01-01T16:00:00Z")
        val starts = listOf("2026-01-02","2025-12-27","2025-12-20","2025-12-04")
        val path = "keys/usage?capability=voice-tts"
        starts.forEachIndexed { index, date ->
            assertEquals("$path&startDate=$date&endDate=2026-01-02",UsagePeriod.entries[index].path("voice-tts",now))
        }
        assertEquals(path,UsagePeriod.All.path("voice-tts",now))
        assertEquals("$path&startDate=2024-02-29&endDate=2024-03-06",
            UsagePeriod.Week.path("voice-tts",Instant.parse("2024-03-06T00:00:00Z")))
    }

    /** 两条记录之间保留空日期，可读零值与不可读请求分别计数。 */
    @Test fun sparseDays() {
        val points = usageTrend(JSONObject("""{
            "range":{"startDate":"2026-12-21","endDate":"2026-12-23"},
            "days":[{"date":"2026-12-21","requests":1,"total":0,"readableRequests":1},
                    {"date":"2026-12-23","requests":2,"total":0,"readableRequests":0}]
        }"""))
        assertEquals(listOf(1L,0L,2L),points.map { it.requests })
        assertEquals(listOf(1L,0L,0L),points.map { it.readable })
        assertEquals("2026-12-22",points[1].start.toString())
    }

    /** 全部历史的首尾记录与大额 Token 不能被趋势图舍弃。 */
    @Test fun allHistory() {
        val points = usageTrend(JSONObject("""{
            "range":{"startDate":"2026-01-01","endDate":"2026-01-31"},
            "days":[{"date":"2026-01-01","requests":1,"total":3000000000,"readableRequests":1},
                    {"date":"2026-01-02","requests":2,"total":100,"readableRequests":2},
                    {"date":"2026-01-31","requests":4,"total":700,"readableRequests":3}]
        }"""))
        assertEquals(16,points.size)
        assertEquals(3L,points.first().requests)
        assertEquals(7L,points.sumOf { it.requests })
        assertEquals(3000000800L,points.sumOf { it.tokens })
        assertEquals("2026-01-31",points.last().end.toString())
    }
}
