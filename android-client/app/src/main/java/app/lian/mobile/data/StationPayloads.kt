package app.lian.mobile.data

import org.json.JSONObject

// --- 只校验展示、分页和操作必需的服务端字段 --- //

/** 计数必须是非负整数，不能把字符串、负值或溢出误当成有效状态。 */
private fun JSONObject.count(key: String): Int {
    val value = opt(key)
    require(value is Number && value.toInt() >= 0 && value.toDouble() == value.toInt().toDouble())
    return value.toInt()
}

/** 在仓库读取阶段拒绝不完整的可写快照，错误由前台请求统一处理。 */
internal fun JSONObject.checkedControls(requestedId: String? = null): JSONObject = apply {
    require(opt("enabled") is Boolean && opt("managed") is Boolean)
    val provider = opt("provider")
    val rate = opt("maxPerMinute")
    require(provider == "sl" || provider == "napcat")
    // 网页配置接受不小于 1 的有限数，移动端提交新值时另行检查正安全整数。
    require(rate is Number && rate.toDouble().isFinite() && rate.toDouble() >= 1)
    require((opt("revision") as? String)?.matches(Regex("[a-f0-9]{64}")) == true)
    require(opt("groups") is JSONObject)
    val policy = optJSONObject("policy")
    require(policy != null && policy.opt("privateEnabled") is Boolean)
    for (key in listOf("groups", "abusiveGroups")) {
        // 早期的版本 1 参与策略允许不带嘴臭覆盖表。
        if (key == "abusiveGroups" && !policy.has(key)) continue
        val flags = policy.optJSONObject(key)
        require(flags != null && flags.keys().asSequence().all { validGroupId(it) && flags.opt(it) is Boolean })
    }
    if (!isNull("operation")) {
        val receipt = optJSONObject("operation")
        require(receipt != null && receipt.opt("state") is String)
        val id = receipt.opt("id") as? String
        require(id != null && id.matches(Regex("[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")))
        require(requestedId == null || requestedId == id)
    }
}

/** 首页与资源页接受未采样容量；完整资源页另需确认每个可点击任务的编号。 */
internal fun JSONObject.resourceSummary(tasks: JSONObject?): ResourceSummary {
    val mode = opt("serverMode")
    require(mode is String)
    val rows = tasks?.optJSONArray("tasks")
    if (tasks != null) require(opt("background_allowed") is Boolean)
    // 资源采样与任务是两个独立端点。坏记录不可点击，也不应抹掉其余主机采样。
    val valid = buildList {
        if (rows != null) repeat(rows.length()) { index ->
            val task = rows.optJSONObject(index) ?: return@repeat
            val id = task.opt("id") as? String ?: return@repeat
            if (id.isNotBlank() && task.opt("kind") is String && task.opt("status") is String) add(task)
        }
    }
    return ResourceSummary((opt("memAvailableMb") as? Number)?.toLong(), (opt("memTotalMb") as? Number)?.toLong(),
        count("queueLength"), mode, this, valid, incompleteTasks = tasks != null && valid.size != rows?.length())
}

/** 移动控制端点要求 JavaScript 正安全整数，不把合法的大于 Int 上限的频率截断。 */
internal fun replyRateValue(text: String): Long? = text.toLongOrNull()?.takeIf { it in 1..9_007_199_254_740_991L }

/** 资源任务允许较长的编号，追踪查询只接收不含控制符且最多 128 字符的非空编号。 */
internal fun traceableTaskId(id: String): Boolean = id.isNotBlank() && id.length <= 128 && id.none { it.code < 32 }

// --- 日志列表与异常详情 --- //

internal val traceIdPattern = Regex("(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})")

/** 非原始日志使用固定分页快照，单独的异常详情按所选事件编号分页。 */
private fun JSONObject.checkPage(snapshot: Boolean) {
    val total = count("total")
    val limit = count("limit")
    val page = count("page")
    require(limit > 0 && page > 0)
    if (snapshot && (total > limit || page > 1)) {
        val cursor = optJSONObject("window")?.opt("snapshot")
        require(cursor is Number && cursor.toLong() in 0..999_999_999_999_999L)
    }
}

/** 每条可打开的异常必须提供编号、知悉状态和独立的恢复说明。 */
private fun JSONObject.checkIncident() {
    require((opt("id") as? String)?.matches(Regex("[a-f0-9]{24}")) == true)
    require(opt("known") is Boolean && opt("title") is String && opt("stateLabel") is String)
    count("count")
}

/** 原始日志不依赖追踪字典和分页，缺调试权限时仍允许界面切换到其他栏目。 */
internal fun JSONObject.tracePage(section: Section): TracePage {
    if (section == Section.Raw) {
        optJSONObject("config")?.let { config ->
            require(config.opt("enabled") is Boolean)
            count("total")
            val lines = optJSONArray("lines")
            require(lines != null && (0 until lines.length()).all { lines.opt(it) is String })
        }
        return TracePage(this, emptyList())
    }
    checkPage(snapshot = true)
    require(opt("timeZone") is String && opt("incomplete") is Boolean)
    val entries = rows("items")
    val lines = when (section) {
        Section.Messages -> entries.map { row ->
            require(row.opt("at") is Number && (row.opt("id") as? String)?.matches(traceIdPattern) == true &&
                row.opt("channelLabel") is String &&
                row.opt("statusLabel") is String && row.opt("reasonLabel") is String)
            TraceLine(row.getString("id"), row.getLong("at"), row.getString("channelLabel"),
                row.getString("statusLabel"), row.getString("reasonLabel"))
        }
        Section.Activity -> {
            entries.forEach { require(it.opt("at") is Number && it.opt("title") is String) }
            emptyList()
        }
        Section.Incidents -> {
            entries.forEach { it.checkIncident() }
            emptyList()
        }
        Section.Raw -> error("原始日志不使用消息分页")
    }
    return TracePage(this, lines)
}

/** 先核对回包确实属于已选异常，避免下一步知悉或下钻选中其他事件。 */
internal fun JSONObject.checkedIncident(id: String): JSONObject = apply {
    checkPage(snapshot = false)
    val item = getJSONObject("item")
    item.checkIncident()
    require(item.getString("id") == id && item.opt("firstAt") is Number && item.opt("lastAt") is Number)
    rows("items").forEach { require(it.opt("id") is String && it.opt("name") is String) }
}

// --- 运行概览与设备清单 --- //

/** 主页只使用接收和回复计数，不因完整概览中的其他区块缺失而失去首页读数。 */
internal fun JSONObject.checkedToday(): JSONObject = apply {
    val stats = getJSONObject("today")
    require(stats.opt("received") is Number && stats.opt("replied") is Number)
}

/** 核对完整概览下钻和时间展示所用字段；尚无接收或回复时对应时间允许为空。 */
internal fun JSONObject.dashboardWith(recent: List<JSONObject>): Dashboard {
    require(opt("timeZone") is String && opt("incomplete") is Boolean && opt("now") is Number)
    require(getJSONObject("today").opt("from") is Number)
    for (key in listOf("lastReceivedAt", "lastConfirmedAt")) require(isNull(key) || opt(key) is Number)
    rows("daily").forEach { require(it.opt("day") is String && it.opt("anonymous") is Number) }
    rows("focus").take(3).forEach { it.checkIncident() }
    val visible = recent.take(3)
    visible.forEach { require(it.opt("title") is String && it.opt("at") is Number) }
    return Dashboard(this, visible)
}

/** 只校验设备操作目标和界面实际读取的审计项，旧设备可不带版本和撤销时间。 */
internal fun JSONObject.checkedDevices(): JSONObject = apply {
    require(count("maxDevices") in 1..100)
    val idPattern = Regex("[a-f0-9]{64}")
    rows("devices").forEach { row ->
        require((row.opt("id") as? String)?.matches(idPattern) == true && row.opt("name") is String)
        require(row.opt("current") is Boolean && row.opt("lastSeen") is Number)
    }
    rows("audits").take(12).forEach { row ->
        require(row.opt("at") is Number && row.opt("event") is String && row.opt("ok") is Boolean)
    }
}
