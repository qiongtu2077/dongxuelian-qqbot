package app.lian.mobile

import app.lian.mobile.data.*
import app.lian.mobile.ui.gaugeReadings
import app.lian.mobile.ui.editProblem
import app.lian.mobile.ui.managedGroupIds
import app.lian.mobile.ui.validLogFilter
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** 确保异常回包在进入 Compose 前被拦截，未采样、无记录与实际零值仍可区分。 */
class StationPayloadsTest {
    // --- 控制与主机采样 --- //

    /** 独立构造实际控制路由返回的最小配置，避免多次测试共享可变对象。 */
    private fun controls() = JSONObject("""{
        "enabled":false,"managed":true,"provider":"sl","maxPerMinute":20,
        "groups":{},"operation":null,"policy":{"privateEnabled":false,"groups":{"102":false,"32":true}}
    }""").put("revision", "f".repeat(64))

    /** 旧版可无嘴臭覆盖；单独覆盖的群不能遗漏，也不能重复同一群。 */
    @Test
    fun controlSnapshotAndPolicy() {
        val policy = controls().checkedControls().getJSONObject("policy")
        assertEquals(listOf("32", "102"), managedGroupIds(policy))
        policy.put("abusiveGroups", JSONObject("""{"102":false,"999":true}"""))
        assertEquals(listOf("32", "102", "999"), managedGroupIds(policy))
        assertThrows(IllegalArgumentException::class.java) { controls().put("managed", "true").checkedControls() }
        assertThrows(IllegalArgumentException::class.java) { controls().put("revision", "bad").checkedControls() }
        assertThrows(IllegalArgumentException::class.java) { controls().put("maxPerMinute", 0).checkedControls() }
        assertThrows(IllegalArgumentException::class.java) {
            controls().put("operation", JSONObject("""{"state":"running"}""")).checkedControls()
        }
        val id = "82b40950-f79e-4011-8b49-ba157c460241"
        val receipt = controls().put("operation", JSONObject().put("state", "confirmed").put("id", id))
        assertSame(receipt, receipt.checkedControls(id))
        assertThrows(IllegalArgumentException::class.java) { receipt.checkedControls(id.replaceFirst("8", "7")) }
        val badPolicy = controls()
        badPolicy.getJSONObject("policy").getJSONObject("groups").put("102", 0)
        assertThrows(IllegalArgumentException::class.java) { badPolicy.checkedControls() }
    }

    /** 保留合法网页旧值，移动端写入则遵守正安全整数边界。 */
    @Test
    fun rateReadAndWriteConstraints() {
        val previous = controls().put("maxPerMinute", 1.5)
        assertSame(previous, previous.checkedControls())
        assertNull(replyRateValue("1.5"))
        assertNull(replyRateValue("0"))
        assertEquals(3_000_000_000L, replyRateValue("3000000000"))
        assertEquals(9_007_199_254_740_991L, replyRateValue("9007199254740991"))
        assertNull(replyRateValue("9007199254740992"))
    }

    /** 禁用保存时可直接定位需要修正的字段，空概率和零概率均是有效输入。 */
    @Test
    fun groupDraftProblems() {
        val draft = GroupDraft("12345", "群名", GroupOption.entries.associateWith { false }, "", "", "0")
        val profile = GroupProfile(draft, listOf("默认"), "10", "0")
        assertNull(draft.editProblem(profile))
        assertTrue(draft.copy(name = "长".repeat(129)).editProblem(profile)!!.contains("备注"))
        assertTrue(draft.copy(randomPercent = "101").editProblem(profile)!!.contains("主动回复"))
        assertTrue(draft.copy(voicePercent = "-7").editProblem(profile)!!.contains("语音"))
        assertTrue(draft.copy(persona = "已删除").editProblem(profile)!!.contains("人格"))
    }

    /** 轻量首页缺少完整策略；任务区的单条损坏不影响硬件读数和其他任务。 */
    @Test
    fun resourceSamplesAndTasks() {
        val snapshot = JSONObject("""{"serverMode":"small","queueLength":0,"memAvailableMb":null,"cpu":{"percent":0}}""")
        val home = snapshot.resourceSummary(null)
        assertEquals(listOf(null, 0.0, null, null), gaugeReadings(home).map { it.percent })
        assertFalse(home.incompleteTasks)
        val tasks = JSONObject("""{"tasks":[]}""")
        assertThrows(IllegalArgumentException::class.java) { snapshot.resourceSummary(tasks) }
        snapshot.put("background_allowed", true).put("memTotalMb", 2048).put("memAvailableMb", 0)
        val empty = snapshot.resourceSummary(tasks)
        assertTrue(empty.tasks.isEmpty())
        assertFalse(empty.incompleteTasks)
        assertTrue(snapshot.resourceSummary(JSONObject()).incompleteTasks)
        tasks.getJSONArray("tasks").put(JSONObject("""{"id":"task-1","kind":"render","status":"pending"}"""))
            .put(JSONObject("""{"kind":"missing-id","status":"failed"}"""))
        val partial = snapshot.resourceSummary(tasks)
        assertTrue(partial.incompleteTasks)
        assertEquals("task-1", partial.tasks.single().getString("id"))
        assertEquals(100.0, gaugeReadings(partial).first().percent)
        val longTask = JSONObject().put("id", "x".repeat(160)).put("kind", "render").put("status", "failed")
        val visible = snapshot.resourceSummary(JSONObject().put("tasks", JSONArray().put(longTask)))
        assertSame(longTask, visible.tasks.single())
        assertFalse(visible.incompleteTasks)
        assertFalse(traceableTaskId(longTask.getString("id")))
        assertTrue(traceableTaskId("x".repeat(128)))
        assertFalse(traceableTaskId("id\n2"))
        assertThrows(IllegalArgumentException::class.java) { snapshot.put("queueLength", "3").resourceSummary(null) }
    }

    // --- 筛选与分页日志 --- //

    /** 只有启用自定义时才检验端点，避免切回快捷时间后旧输入继续阻塞查询。 */
    @Test
    fun filterRange() {
        val valid = mapOf("range" to "custom", "from" to "0", "to" to "1000")
        assertTrue(validLogFilter(valid))
        for (value in listOf("", "-1", "1000", "1001", "9".repeat(16), "1.5")) {
            assertFalse(validLogFilter(valid + ("from" to value)))
        }
        assertFalse(validLogFilter(valid - "to"))
        assertTrue(validLogFilter(mapOf("range" to "today", "from" to "invalid")))
    }

    /** 空列表和单条记录来自服务器页面；只有可翻页时才要求分页快照。 */
    private fun page() = JSONObject("""{"total":0,"page":1,"limit":50,"incomplete":false,"timeZone":"UTC","items":[]}""")

    /** 空页与无调试权限可正常显示，错误的计数或调试状态不能进入绘制层。 */
    @Test
    fun emptyAndRawLogs() {
        for (section in listOf(Section.Messages, Section.Activity, Section.Incidents)) {
            assertTrue(page().tracePage(section).lines.isEmpty())
            assertThrows(IllegalArgumentException::class.java) { page().put("limit", 0).tracePage(section) }
            assertThrows(IllegalArgumentException::class.java) { page().put("total", 51).tracePage(section) }
            val next = page().put("total", 51).put("window", JSONObject().put("snapshot", 123))
            assertTrue(next.tracePage(section).lines.isEmpty())
        }
        assertTrue(JSONObject().tracePage(Section.Raw).lines.isEmpty())
        val raw = JSONObject("""{"config":{"enabled":false},"lines":[],"total":0}""")
        assertEquals(0, raw.tracePage(Section.Raw).result.getInt("total"))
        assertThrows(IllegalArgumentException::class.java) { raw.put("lines", "错误类型").tracePage(Section.Raw) }
    }

    /** 一个消息编号同时供时间线和单条脱敏复制使用，拒绝不属于协议的编号格式。 */
    @Test
    fun traceRows() {
        val row = JSONObject("""{"at":1200,"channelLabel":"测试群","statusLabel":"已回复","reasonLabel":"已确认"}""")
        val data = page().put("total", 1).put("items", JSONArray().put(row))
        for (id in listOf("a".repeat(32), "82b40950-f79e-4011-8b49-ba157c460241")) {
            row.put("id", id)
            assertEquals(id, data.tracePage(Section.Messages).lines.single().id)
        }
        row.put("id", "-".repeat(32))
        assertThrows(IllegalArgumentException::class.java) { data.tracePage(Section.Messages) }
        row.remove("title")
        assertThrows(IllegalArgumentException::class.java) { data.tracePage(Section.Activity) }
        row.put("title", "测试动态")
        assertTrue(data.tracePage(Section.Activity).lines.isEmpty())
    }

    /** 核对异常详情归属，并允许尚未恢复的事件缺少恢复时间。 */
    @Test
    fun incidentIdentity() {
        val id = "a".repeat(24)
        val item = JSONObject("""{"known":false,"title":"测试异常","stateLabel":"待观察","count":1,
            "firstAt":10,"lastAt":11,"destination":"control"}""").put("id", id)
        val payload = page().put("item", item)
        assertSame(payload, payload.checkedIncident(id))
        assertThrows(IllegalArgumentException::class.java) { payload.checkedIncident("b".repeat(24)) }
        val list = page().put("items", JSONArray().put(item)).put("total", 1)
        assertTrue(list.tracePage(Section.Incidents).lines.isEmpty())
        item.remove("known")
        assertThrows(IllegalArgumentException::class.java) { list.tracePage(Section.Incidents) }
    }

    // --- 首页、完整概览与授权 --- //

    /** 首页计数独立可用，完整页对时间、匿名统计和可点击异常另做检查。 */
    @Test
    fun overviewAndPartialHome() {
        val home = JSONObject("""{"today":{"received":0,"replied":0,"from":0}}""")
        assertSame(home, home.checkedToday())
        assertThrows(IllegalArgumentException::class.java) { home.dashboardWith(emptyList()) }
        val full = home.put("timeZone", "UTC").put("incomplete", false).put("now", 111)
            .put("lastReceivedAt", JSONObject.NULL).put("daily", JSONArray()).put("focus", JSONArray())
        assertTrue(full.dashboardWith(emptyList()).recent.isEmpty())
        assertThrows(IllegalArgumentException::class.java) {
            full.dashboardWith(listOf(JSONObject().put("at", 0)))
        }
        full.getJSONArray("daily").put(JSONObject("""{"day":"2027-01-01","anonymous":"错误类型"}"""))
        assertThrows(IllegalArgumentException::class.java) { full.dashboardWith(emptyList()) }
        full.getJSONObject("today").remove("replied")
        assertThrows(IllegalArgumentException::class.java) { full.checkedToday() }
    }

    /** 空设备和审计列表仍可打开，错误的本机标志和审计状态不能呈现为可点击设备。 */
    @Test
    fun devicesAndAudits() {
        val response = JSONObject("""{"maxDevices":7,"devices":[],"audits":[]}""")
        assertSame(response, response.checkedDevices())
        val device = JSONObject("""{"lastSeen":0,"name":"隔离设备","current":true}""").put("id", "c".repeat(64))
        val audit = JSONObject("""{"at":0,"event":"device.policy","ok":true}""")
        response.getJSONArray("devices").put(device)
        response.getJSONArray("audits").put(audit)
        assertSame(response, response.checkedDevices())
        device.put("current", "false")
        assertThrows(IllegalArgumentException::class.java) { response.checkedDevices() }
        device.put("current", true)
        audit.remove("ok")
        assertThrows(IllegalArgumentException::class.java) { response.checkedDevices() }
    }

    // --- 用量范围与可读性 --- //

    /** 不可读与无调用都不要求 Token；旧账本缺少归属时仍保留趋势与汇总。 */
    @Test
    fun emptyAndUnavailableUsage() {
        val all = JSONObject("""{"range":{},"days":[]}""")
        assertSame(all, all.checkedUsage(UsagePeriod.All))
        assertThrows(IllegalArgumentException::class.java) { all.checkedUsage(UsagePeriod.Today) }
        val data = JSONObject("""{
            "range":{"startDate":"2027-01-01","endDate":"2027-01-02"},
            "days":[{"date":"2027-01-01","requests":3,"readableRequests":0}],
            "summary":{"requests":3,"unreadableRequests":3},"readable":false,
            "purposes":[{"key":"chat","requests":3,"readableRequests":0,"unreadableRequests":3}]
        }""")
        assertSame(data, data.checkedUsage(UsagePeriod.Week))
        assertEquals(listOf(3L, 0L), usageTrend(data).map { it.requests })
        assertFalse(data.has("models"))
        assertTrue(data.has("purposes"))
        data.put("readable", true)
        assertThrows(IllegalArgumentException::class.java) { data.checkedUsage(UsagePeriod.Week) }
    }

    /** 趋势图拒绝反向范围及区间外日期，不因某种可选归属坏行而丢掉整份用量。 */
    @Test
    fun usageBoundsAndOptionalDimensions() {
        val data = JSONObject("""{
            "range":{"startDate":"2027-01-01","endDate":"2027-02-28"},
            "days":[{"date":"2027-01-01","requests":1,"total":3000000000,"readableRequests":1}],
            "summary":{"requests":1,"unreadableRequests":0,"total":3000000000,"input":3000000000,
                "output":0,"cacheRead":0,"cacheCreation":0},"readable":true,"models":[{"requests":"坏行"}]
        }""")
        assertSame(data, data.checkedUsage(UsagePeriod.All))
        assertFalse(data.has("models"))
        assertEquals(3_000_000_000L, usageTrend(data).first().tokens)
        val day = data.getJSONArray("days").getJSONObject(0)
        day.put("date", "2026-12-31")
        assertThrows(IllegalArgumentException::class.java) { data.checkedUsage(UsagePeriod.All) }
        day.put("date", "2027-03-01")
        assertThrows(IllegalArgumentException::class.java) { data.checkedUsage(UsagePeriod.All) }
        day.put("date", "2027-01-01")
        data.getJSONObject("range").put("endDate", "2026-12-31")
        assertThrows(IllegalArgumentException::class.java) { data.checkedUsage(UsagePeriod.All) }
    }
}
