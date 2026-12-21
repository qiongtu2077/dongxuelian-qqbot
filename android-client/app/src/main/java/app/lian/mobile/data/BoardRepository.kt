package app.lian.mobile.data

import android.content.Context
import app.lian.mobile.auth.*
import org.json.JSONObject

data class ResourceSummary(val available: Long?, val total: Long?, val waiting: Int, val mode: String)
data class TraceLine(val id: String, val time: Long, val channel: String, val status: String, val reason: String)
data class Step(val at: Long, val title: String, val detail: String)
data class TracePage(val lines: List<TraceLine>, val incomplete: Boolean, val zone: String)

/** 单服务器资料与会话。只在串行的后台任务内访问，不保存配对码及管理员密码。 */
class BoardRepository(context: Context) {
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
        store.clear(profile?.connection)
        current = null
        profile = null
    }

    // --- 现有控制台只读视图和维护开关 --- //

    /** 所有远程操作经同一个签名登录客户端，离线没有可用会话。 */
    private fun api(): DeviceClient = current ?: throw ClientFailure("请重新连接服务器")

    /** 进程与协议选择分开读取，进程存在不能证明账号在线。 */
    fun refresh() {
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
    }

    /** 按真实接口读取内存和排队数，不使用原型占位数字。 */
    fun resources(): ResourceSummary {
        val data = api().call("resource/status")
        // 控制台在尚未采到内存数据时返回 null，队列仍可独立显示。
        val available = if (data.isNull("memAvailableMb")) null else data.getLong("memAvailableMb")
        val total = if (data.isNull("memTotalMb")) null else data.getLong("memTotalMb")
        return ResourceSummary(available, total,
            data.getInt("queueLength"), data.getString("serverMode"))
    }

    /** 管理员确认仅提升当前设备会话，不接收或复用网页令牌。 */
    fun verify(password: String) {
        val result = api().call("admin/verify", JSONObject().put("password", password))
        if (!result.getBoolean("device")) throw ClientFailure("未取得设备管理权限")
    }

    /** 切换维护后回读结果；若网络中断不重复提交。 */
    fun maintenance(enabled: Boolean) {
        api().call("maintenance", JSONObject().put("enabled", enabled), "PUT")
        refresh()
        if (profile?.snapshot?.maintenance != enabled) throw ClientFailure("未确认维护状态，请重新刷新")
    }

    /** 仅在主动查看时请求已授权的消息摘要，消息不落本地缓存。 */
    fun traces(): TracePage {
        val result = api().call("message-trace/list?range=today")
        val rows = result.getJSONArray("items")
        val lines = List(rows.length()) { index ->
            val row = rows.getJSONObject(index)
            TraceLine(row.getString("id"), row.getLong("at"), row.getString("channelLabel"),
                row.getString("statusLabel"), row.getString("reasonLabel"))
        }
        return TracePage(lines, result.getBoolean("incomplete"), result.getString("timeZone"))
    }

    /** 仅请求选中的追踪编号，按服务端已排序的事件还原详情。 */
    fun timeline(id: String): List<Step> {
        require(id.matches(Regex("[a-f0-9-]{32,36}")))
        val events = api().call("message-trace/detail?id=$id").getJSONObject("item").getJSONArray("events")
        return List(events.length()) { index ->
            val item = events.getJSONObject(index)
            Step(item.getLong("at"), item.getString("label"), item.getString("detail"))
        }
    }
}
