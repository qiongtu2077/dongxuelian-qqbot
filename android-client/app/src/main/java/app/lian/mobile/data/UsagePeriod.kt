package app.lian.mobile.data

import org.json.JSONObject
import java.net.URLEncoder
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit

/** 与服务器按北京时间记录的能力日账一致，最近 N 天包含今天。 */
enum class UsagePeriod(val label: String, private val days: Long) {
    Today("今日", 1), Week("7 天", 7), Fortnight("14 天", 14), Month("30 天", 30), All("全部", 0);

    /** 每次刷新重新计算日期，全部历史由服务器按该能力的首末记录确定范围。 */
    fun path(capability: String, now: Instant = Instant.now()): String {
        val base = "keys/usage?capability=" + URLEncoder.encode(capability, "UTF-8")
        if (this == All) return base
        val today = now.atOffset(ZoneOffset.ofHours(8)).toLocalDate()
        return "$base&startDate=${today.minusDays(days - 1)}&endDate=$today"
    }
}

// --- 每日趋势 --- //

/** 每一列代表一个连续日期区间，保留整数统计，避免大额 Token 转换时溢出。 */
internal data class UsagePoint(val start: LocalDate, val end: LocalDate, val requests: Long = 0,
                               val tokens: Long = 0, val readable: Long = 0)

/** 近 30 天内逐日补齐空白，全部历史超过 30 天时按等长区间合计，末段截到实际结束日。 */
internal fun usageTrend(data: JSONObject): List<UsagePoint> {
    val range = data.getJSONObject("range")
    val first = LocalDate.parse(range.getString("startDate"))
    val last = LocalDate.parse(range.getString("endDate"))
    val length = ChronoUnit.DAYS.between(first,last) + 1
    val span = (length + 29) / 30
    val points = MutableList(((length + span - 1) / span).toInt()) { index ->
        val start = first.plusDays(index * span)
        UsagePoint(start,minOf(start.plusDays(span - 1),last))
    }
    for (day in data.rows("days")) {
        val index = (ChronoUnit.DAYS.between(first,LocalDate.parse(day.getString("date"))) / span).toInt()
        val item = points[index]
        points[index] = item.copy(requests = item.requests + day.getLong("requests"),
            tokens = item.tokens + day.getLong("total"), readable = item.readable + day.getLong("readableRequests"))
    }
    return points
}
