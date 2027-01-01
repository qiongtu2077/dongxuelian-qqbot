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

// --- 日账边界与可选归属 --- //

/** 归属维度按整组校验，不把残缺的一部分当作完整的业务或模型分布。 */
private fun JSONObject.completeBreakdown(key: String): Boolean {
    val items = optJSONArray(key) ?: return false
    return (0 until items.length()).all { index ->
        val row = items.optJSONObject(index) ?: return@all false
        row.opt("key") is String && row.opt("requests") is Number && row.opt("unreadableRequests") is Number &&
            row.opt("readableRequests") is Number && (row.getLong("readableRequests") == 0L || row.opt("total") is Number)
    }
}

/** 仓库先验证展示必需的日期、计数和趋势，不要求空账本或不可读请求提供 Token 明细。 */
internal fun JSONObject.checkedUsage(period: UsagePeriod): JSONObject = apply {
    val range = getJSONObject("range")
    val hasDays = getJSONArray("days").length() > 0
    if (hasDays || period != UsagePeriod.All) {
        require(range.opt("startDate") is String && range.opt("endDate") is String)
    }
    if (!hasDays) return@apply
    val summary = getJSONObject("summary")
    require(opt("readable") is Boolean && summary.opt("requests") is Number && summary.opt("unreadableRequests") is Number)
    if (getBoolean("readable")) {
        for (key in listOf("total", "input", "output", "cacheCreation", "cacheRead")) require(summary.opt(key) is Number)
    }
    // 与 UI 使用相同的分桶算法，坏日期、越界日和溢出均在请求错误处理范围内终止。
    usageTrend(this)
    for (key in listOf("models", "purposes")) if (has(key) && !completeBreakdown(key)) remove(key)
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
    require(first.year in 1..9999 && last.year in 1..9999 && !last.isBefore(first))
    val length = ChronoUnit.DAYS.between(first,last) + 1
    val span = (length + 29) / 30
    val points = MutableList(((length + span - 1) / span).toInt()) { index ->
        val start = first.plusDays(index * span)
        UsagePoint(start,minOf(start.plusDays(span - 1),last))
    }
    for (day in data.rows("days")) {
        val date = LocalDate.parse(day.getString("date"))
        // 先检查原始日期，跨月聚合后用整数除法会把靠近左边界的负偏移误算为第一列。
        require(date in first..last && day.opt("requests") is Number && day.opt("readableRequests") is Number)
        val index = (ChronoUnit.DAYS.between(first, date) / span).toInt()
        val item = points[index]
        val requests = day.getLong("requests")
        val readable = day.getLong("readableRequests")
        require(requests >= 0L && readable >= 0L && (readable == 0L || day.opt("total") is Number))
        val tokens = if (readable == 0L) 0L else day.getLong("total")
        points[index] = item.copy(requests = Math.addExact(item.requests, requests),
            tokens = Math.addExact(item.tokens, tokens), readable = Math.addExact(item.readable, readable))
    }
    return points
}
