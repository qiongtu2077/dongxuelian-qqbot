package app.lian.mobile.data

import android.content.Context
import app.lian.mobile.auth.*
import org.json.JSONObject
import app.lian.mobile.alerts.Alerts
import java.net.URLEncoder

data class ResourceSummary(val available: Long?, val total: Long?, val waiting: Int, val mode: String, val data: JSONObject, val tasks: List<JSONObject>)
data class TraceLine(val id: String, val time: Long, val channel: String, val status: String, val reason: String)
data class Step(val at: Long, val title: String, val detail: String, val code: String, val task: String)
enum class Section(val label: String, val path: String) {
    Messages("追踪", "message-trace/list"), Activity("动态", "message-trace/activity"),
    Incidents("异常", "message-trace/incidents"), Raw("原始", "bot/activity")
}
data class Query(val section: Section = Section.Messages, val filters: Map<String,String> = mapOf("range" to "today"),
    val page: Int = 1, val snapshot: Long? = null)
data class TracePage(val result: JSONObject, val lines: List<TraceLine>)
data class Dashboard(val today: JSONObject, val recent: List<JSONObject>)

/** 按接口定义读取对象列表。 */
fun JSONObject.rows(key: String): List<JSONObject> {
    val array = getJSONArray(key)
    return List(array.length()) { array.getJSONObject(it) }
}

/** 可空字段明确区分缺失与数字零。 */
fun JSONObject.label(key: String, missing: String = "未知") = if (isNull(key)) missing else getString(key)

/** 只有服务运行、协议已连接且登录账号已核对时，才展示完整 QQ 号。 */
class BotStatus(bot: JSONObject) {
    val evidence = bot.optJSONObject("evidence")
    // 停机时服务器也可能返回配置号，不能据此认定有账号在线。
    val onlineQq = if (bot.getBoolean("running") && evidence?.optString("adapter") == "connected" &&
        evidence.optString("account") == "online") bot.label("qq", "") else ""
    // 只认同一份在线回执中的昵称，旧版服务端缺少该字段时留空。
    val onlineNickname = if (onlineQq.isBlank()) "" else (evidence?.opt("nickname") as? String)?.trim().orEmpty()
}

/** 单服务器资料与会话。只有首页的无副作用读取可以并行，变更身份前先等待这些请求退出。 */
class BoardRepository(private val context: Context) {
    private val store = ConnectionStore(context)
    private var current: DeviceClient? = null
    var profile: StoredConnection? = null
        private set

    // --- 设备生命周期 --- //

    /** 从原子文件恢复身份，损坏时保留文件等待用户处理。 */
    fun restore() { profile = store.read() }

    /** 在发送配对请求前保存可恢复的密钥引用，断网后用相同身份尝试挑战登录。 */
    fun bind(candidate: Candidate, manualCode: String) {
        check(profile == null)
        val request = candidate.request ?: manualRequest(candidate, manualCode)
        if (request.expires <= System.currentTimeMillis()) throw ClientFailure("配对码已过期，请重新生成")
        val (alias, signer) = store.newSigner()
        val target = candidate.target
        val connection = Connection(target, alias, signer.id, true)
        val client = DeviceClient(target, signer, candidate.transport)
        val staged = StoredConnection(connection)
        try {
            store.write(staged)
        } catch (failure: Exception) {
            store.clear(connection)
            throw failure
        }
        profile = staged
        try {
            client.pair(request)
        } catch (failure: ServiceFailure) {
            // 仅明确拒绝才能丢弃尚未绑定的密钥。服务异常可能发生在登记已经成功之后。
            if (failure.code in setOf("PAIRING_INVALID", "PAIRING_USED", "PROOF_INVALID", "DEVICE_LIMIT",
                    "DEVICE_EXISTS", "INSTANCE_MISMATCH", "FINGERPRINT_MISMATCH", "INVALID_DEVICE",
                    "INVALID_KEY", "CLIENT_UPGRADE_REQUIRED", "LOGIN_LOCKED")) clearLocal()
            throw failure
        }
        saveVerified(connection, client)
    }

    /** 仅在登录成功后替换已确认地址与指纹，失败时原配置仍可用。 */
    fun reconnect(candidate: Candidate? = null) {
        val saved = checkNotNull(profile).connection
        val target = candidate?.target ?: saved.target
        if (target.instance != saved.target.instance) throw ClientFailure("不能将此设备身份用于其他服务器")
        val transport = candidate?.transport ?: Transport(target.origin, probeCertificate(target.origin), target.pin)
        val client = DeviceClient(target, store.signer(saved), transport)
        try {
            client.login()
        } catch (failure: ServiceFailure) {
            // 新地址尚未登录时，不允许它依据一次失败清空原服务器的连接资料。
            if (candidate != null && failure.code == "DEVICE_REVOKED")
                throw ClientFailure("新地址未确认本机授权，已保留原连接。请核对服务器或联系管理员。")
            throw failure
        }
        saveVerified(saved.copy(target = target), client)
    }

    /** 登录回执确认后清除待恢复标记。缓存只在本实例内沿用。 */
    private fun saveVerified(connection: Connection, client: DeviceClient) {
        val verified = StoredConnection(connection.copy(pending = false), profile?.snapshot)
        store.write(verified)
        profile = verified
        current = client
    }

    /** 启用本机解绑后先等服务端确认，失败不得假报已撤销。 */
    fun unbind() {
        api().call("mobile/unbind", JSONObject())
        clearLocal()
    }

    /** 本机清除不会撤销其他设备或删除旧私人通道。 */
    fun clearLocal() {
        Alerts.stop(context,true)
        store.clear(profile?.connection)
        current = null
        profile = null
    }

    // --- 现有控制台只读视图和维护开关 --- //

    /** 所有远程操作经同一个签名登录客户端，离线没有可用会话。 */
    private fun api(): DeviceClient = current ?: throw ClientFailure("请重新连接服务器")

    /** 每次打开工具都绑定当前已验证的设备和服务器。 */
    internal fun tools() = api().tools()

    /** 只允许当前已验证实例管理群和私聊名单。 */
    internal fun participation() = ParticipationApi(api()::participation)

    /** 横屏首页只更新账号证据，不读取或改写维护、协议和版本快照。 */
    fun accountStatus() = BotStatus(api().call("bot/status"))

    /** 进程与协议选择分开读取，进程存在不能证明账号在线。 */
    fun refresh(): BotStatus {
        val service = api()
        val bot = service.call("bot/status")
        val mode = service.call("maintenance")
        val protocol = service.call("protocol/status")
        val release = service.call("status").optJSONObject("release")
        val label = when {
            !protocol.getBoolean("supported") -> "当前系统不支持查询"
            protocol.getBoolean("switching") -> "正在切换"
            protocol.getString("selected") == "sl" -> "SnowLuma"
            protocol.getString("selected") == "napcat" -> "NapCat"
            else -> "未知"
        }
        val snapshot = Snapshot(System.currentTimeMillis(), bot.getBoolean("running"), mode.getBoolean("enabled"),
            label, release?.optString("version").orEmpty().take(64))
        val next = checkNotNull(profile).copy(snapshot = snapshot)
        store.write(next)
        profile = next
        return BotStatus(bot)
    }

    /** 按真实接口读取内存和排队数，不使用原型占位数字。 */
    fun resources(includeTasks: Boolean = true): ResourceSummary {
        // 旧控制台忽略 view 参数并返回完整总览，读取的字段保持一致。
        val data = api().call(if (includeTasks) "resource/status" else "resource/status?view=home")
        // 控制台在尚未采到内存数据时返回 null，队列仍可独立显示。
        val available = if (data.isNull("memAvailableMb")) null else data.getLong("memAvailableMb")
        val total = if (data.isNull("memTotalMb")) null else data.getLong("memTotalMb")
        val tasks = if (includeTasks) api().call("resource/tasks?limit=60").rows("tasks") else emptyList()
        return ResourceSummary(available, total, data.getInt("queueLength"), data.getString("serverMode"), data, tasks)
    }

    // --- 控制、查询和提醒 --- //

    /** 横屏首页仅使用今日计数，完整运行概览再加载最近动态。 */
    fun today() = api().call("message-trace/today")

    /** 四项指标与下钻共享服务端接收日。 */
    fun dashboard(): Dashboard {
        val today = today()
        val recent = api().call("message-trace/activity?range=today").rows("items")
        return Dashboard(today, recent.take(3))
    }

    /** 每个筛选值单独编码，翻页保留服务器快照边界。 */
    fun logs(query: Query, previous: JSONObject? = null): TracePage {
        val params = query.filters.toMutableMap()
        if (query.section == Section.Raw) params["limit"] = "150" else params["page"] = query.page.toString()
        if (previous != null && previous.has("filterKey")) {
            params["since"] = previous.getLong("lastId").toString()
            params["filterKey"] = previous.getString("filterKey")
        }
        query.snapshot?.let { params["snapshot"] = it.toString() }
        val encoded = params.entries.filter { it.value.isNotBlank() }.joinToString("&") {
            it.key + "=" + URLEncoder.encode(it.value, "UTF-8")
        }
        val result = api().call(query.section.path + "?" + encoded)
        val lines = if (query.section != Section.Messages) emptyList() else result.rows("items").map {
            TraceLine(it.getString("id"), it.getLong("at"), it.getString("channelLabel"),
                it.getString("statusLabel"), it.getString("reasonLabel"))
        }
        return TracePage(result, lines)
    }

    /** 保持模块选择，仅切换调试开关，追踪设置独立。 */
    fun debug(config: JSONObject) {
        val next = JSONObject(config.toString()).put("enabled", !config.getBoolean("enabled"))
        api().call("logging", next, "PUT")
    }

    /** 仅读取服务端脱敏后的单条复制文本。 */
    fun copyTrace(id: String): String {
        require(id.matches(Regex("[a-f0-9-]{32,36}")))
        return api().call("message-trace/copy?id=$id").getString("text")
    }

    /** 按已选记录还原技术证据。 */
    fun timeline(id: String): List<Step> {
        require(id.matches(Regex("[a-f0-9-]{32,36}")))
        return api().call("message-trace/detail?id=$id").getJSONObject("item").rows("events").map {
            Step(it.getLong("at"), it.getString("label"), it.getString("detail"), it.getString("code"), it.optString("taskId"))
        }
    }

    /** 全局知悉不改变异常的恢复状态。 */
    fun incident(id: String, page: Int, known: Boolean = false): JSONObject {
        require(id.matches(Regex("[a-f0-9]{24}")))
        if (known) {
            api().call("message-trace/known", JSONObject().put("id",id))
            Alerts.cancel(context,id)
        }
        return api().call("message-trace/incident?id=$id&page=$page")
    }

    /** 正文只提交一次。GET 可在丢包或进程重启后恢复最近一次命令的状态。 */
    fun control(command: JSONObject? = null, id: String? = null): JSONObject {
        if (command != null) api().call("mobile/control",command)
        return api().call("mobile/control" + (id?.let { "?id=$it" } ?: ""))
    }

    /** 交由服务端对同一日期范围的用量、模型和业务进行聚合。 */
    fun usage(capability: String, period: UsagePeriod) = api().call(period.path(capability))

    /** 只允许按明确选中的设备编号撤销其他设备。 */
    fun devices(revoke: String? = null): JSONObject {
        if (revoke != null) {
            require(revoke.matches(Regex("[a-f0-9]{64}")) && revoke != profile?.connection?.deviceId)
            api().call("mobile/revoke",JSONObject().put("id",revoke))
        }
        return api().call("mobile/devices")
    }

    /** 复用当前前台会话，避免轮询替换管理员授权。 */
    fun reminders() = Alerts.poll(context, checkNotNull(profile).connection, api())
}
