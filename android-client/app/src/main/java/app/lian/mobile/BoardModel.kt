package app.lian.mobile

import android.app.Application
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.lian.mobile.HomeReads.Part
import app.lian.mobile.auth.*
import app.lian.mobile.auth.Target
import app.lian.mobile.data.*
import app.lian.mobile.update.Updates
import java.io.IOException
import java.util.UUID
import org.json.JSONObject
import app.lian.mobile.alerts.Alerts
import app.lian.mobile.alerts.scope
import java.security.GeneralSecurityException
import javax.net.ssl.SSLException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class Page(val label: String) {
    Welcome("莲莲控制台"), Paste("粘贴配对信息"), Manual("手动配对"), Verify("核对证书指纹"),
    Home("莲莲控制台"), Control("控制"), Logs("日志中心"), Resources("资源"), More("其他"), Tools("控制台工具"),
    About("关于与更新"), Server("服务器连接"), Address("修改服务器地址"), Detail("消息详情"), Appearance("外观与主题"),
    Incident("异常详情"), Groups("群聊与私聊"), Devices("授权设备"), AlertsPage("异常通知"), Usage("模型用量"), Licenses("许可与组件"),
    GroupDetail("群详情"), PrivateDetail("私聊详细设置"), Today("运行概览"), Display("横屏显示设置")
}

enum class Appearance(val text: String) {
    System("跟随系统"), Light("浅色"), Dark("深色"), Lian("莲莲"), Endfield("终末地")
}
enum class Prompt { Command, Unbind, Clear, Revoke, Debug }

val mainPages = listOf(Page.Home, Page.Control, Page.Logs, Page.Resources, Page.More)

/** 前台操作串行，横屏首页读数独立更新。敏感数据不进入可保存的界面状态。 */
class BoardModel(application: Application) : AndroidViewModel(application) {
    val updates = Updates(application, viewModelScope)
    private val repo = BoardRepository(application)
    private val homeReads = HomeReads(viewModelScope, ::homeFailure)
    val homeLoading get() = homeReads.loading
    val resourceLoading get() = homeReads.resourceLoading
    val homeFailed get() = homeReads.failed
    private var restoring by mutableStateOf(false)
    val canChooseAppearance get() = !busy || restoring
    private val stationHome get() = page == Page.Home && appearance == Appearance.Endfield
    var tool by mutableStateOf(Tool.Models)
        private set

    /** 只从固定目录打开工具，保留返回页。 */
    fun openTool(item: Tool) {
        if (!online || busy || prompt != null) return
        tool = item
        navigate(Page.Tools)
    }

    /** 离线时不创建工具连接。 */
    internal fun toolSession() = repo.tools()
    private val prefs = application.getSharedPreferences("appearance", Context.MODE_PRIVATE)
    private data class Destination(val page: Page, val query: Query, val event: String = "", val evidencePage: Int = 1)
    private val stack = mutableListOf<Destination>()
    val nestedLogs get() = page == Page.Logs && stack.isNotEmpty()
    private var pending: Candidate? = null
    private var manualCode = ""
    private val app = application
    private var command: JSONObject? = null
    private var revokeId = ""
    private var clicked: Pair<String,String>? = null
    private var incidentId = ""
    private var polling = false
    var query by mutableStateOf(Query())
        private set
    var dashboard by mutableStateOf<Dashboard?>(null)
        private set
    var botStatus by mutableStateOf<BotStatus?>(null)
        private set
    var incident by mutableStateOf<JSONObject?>(null)
        private set
    var controls by mutableStateOf<JSONObject?>(null)
        private set
    var devices by mutableStateOf<JSONObject?>(null)
        private set
    var usage by mutableStateOf<JSONObject?>(null)
        private set
    var capability by mutableStateOf("text")
        private set
    var usagePeriod by mutableStateOf(UsagePeriod.Week)
        private set
    var confirmation by mutableStateOf("")
        private set
    var alertsEnabled by mutableStateOf(false)
        private set
    var rawAuto by mutableStateOf(false)
    var operationId by mutableStateOf("")
        private set
    private var networkLost = false
    private var refreshWhenIdle = false
    var page by mutableStateOf(Page.Welcome)
        private set
    var appearance by mutableStateOf(Appearance.entries.first { it.name == prefs.getString("theme", "System") })
        private set
    var stationMotion by mutableStateOf(prefs.getBoolean("stationMotion", true))
        private set
    var stationDisplay by mutableStateOf(StationDisplay(
        prefs.getInt("stationUiPercent", 100),
        prefs.getInt("stationFontPercent", 100),
        prefs.getInt("stationSplitOffset", 0)
    ).bounded())
        private set
    var profile by mutableStateOf<StoredConnection?>(null)
        private set
    var candidate by mutableStateOf<Target?>(null)
        private set
    var online by mutableStateOf(false)
        private set
    var secureFileError by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var notice by mutableStateOf("")
        private set
    var prompt by mutableStateOf<Prompt?>(null)
    var traces by mutableStateOf<TracePage?>(null)
        private set
    var resources by mutableStateOf<ResourceSummary?>(null)
        private set
    var homeResources by mutableStateOf<ResourceSummary?>(null)
        private set
    var homeToday by mutableStateOf<JSONObject?>(null)
        private set
    var groupDetail by mutableStateOf<GroupProfile?>(null)
        private set
    var privateAccounts by mutableStateOf<List<String>?>(null)
        private set
    private var editingGroup = ""
    var selected by mutableStateOf<TraceLine?>(null)
        private set
    var steps by mutableStateOf<List<Step>>(emptyList())
        private set

    init {
        runAction {
            try {
                withContext(Dispatchers.IO) { repo.restore() }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                secureFileError = true
                throw ClientFailure("无法解密本机连接资料，已保留原文件。请检查应用身份或清除后重新配对。")
            }
            if (repo.profile != null) {
                profile = repo.profile
                root(Page.Home)
                if (!networkLost) {
                    // 只放行本地设置。身份和完整状态核验结束前，远程入口仍不可用。
                    restoring = true
                    try { connect() } finally { restoring = false }
                }
            }
        }
    }

    // --- 导航与界面生命周期 --- //

    /** 切换主栏目，以当前页面为新返回根。 */
    private fun root(destination: Page) {
        stack.clear()
        page = destination
    }

    /** 保留异常的真实编号与分页，关联查询打开另一条异常后仍能回到原对象。 */
    private fun currentDestination() = if (page == Page.Incident)
        Destination(page, query, incidentId, incident?.getInt("page") ?: 1)
    else Destination(page, query)

    /** 进入一级或详情页面，按需读取当前栏数据。 */
    fun navigate(destination: Page) {
        if (prompt != null) return
        if (busy && !(restoring && destination in listOf(Page.Home, Page.Appearance, Page.Display, Page.More,
                Page.About, Page.Licenses, Page.Server, Page.AlertsPage))) return
        // 本地设置页与首页共用同一批读数。网页工具单独建立会话，其他远程页由 runAction 接管。
        if (destination == Page.Tools) homeReads.cancel()
        notice = ""
        if (destination in mainPages) root(destination)
        else { stack.add(currentDestination()); page = destination }
        if (!online) return
        if (stationHome) refreshStation()
        else if (destination in listOf(Page.Logs, Page.Resources, Page.Groups, Page.Devices, Page.Usage,
                Page.Home, Page.Control, Page.Today, Page.GroupDetail, Page.PrivateDetail)) refresh()
    }

    /** 离开确认页时销毁未提交配对信息。 */
    fun back() {
        if (busy && !restoring) return
        if (page == Page.GroupDetail) groupDetail = null
        if (page == Page.PrivateDetail) privateAccounts = null
        if (page == Page.Verify) clearChallenge()
        notice = ""
        val previous = stack.removeLastOrNull()
        page = previous?.page ?: if (profile != null) Page.Home else Page.Welcome
        // 关联消息是下钻页。返回异常后恢复此前栏目及其分页快照。
        if (previous != null && previous.query != query) {
            query = previous.query
            traces = null
        }
        if (previous?.page == Page.Incident &&
            (incidentId != previous.event || incident?.optInt("page") != previous.evidencePage)) {
            incidentId = previous.event
            incident = null
            if (online) runAction {
                incident = withContext(Dispatchers.IO) { repo.incident(previous.event, previous.evidencePage) }
            }
        }
        if (online && page == Page.Logs && traces == null) refresh()
        if (online && stationHome) refreshStation()
        else if (online && (page == Page.Home || page == Page.Today) && dashboard == null) refresh()
        if (online && page == Page.Groups) refresh()
    }

    /** 存储纯界面偏好，不存放任何身份材料。 */
    fun chooseAppearance(value: Appearance) {
        if (!canChooseAppearance || value == appearance) return
        if (appearance == Appearance.Endfield) homeReads.cancel()
        appearance = value
        prefs.edit().putString("theme", value.name).apply()
        if (value == Appearance.Endfield || value == Appearance.Lian) {
            navigate(if (profile == null) Page.Welcome else Page.Home)
        }
    }

    /** 只在本机保存终末地的动态视差偏好。 */
    fun chooseStationMotion(enabled: Boolean) {
        stationMotion = enabled
        prefs.edit().putBoolean("stationMotion", enabled).apply()
    }

    /** 一次提交三项显示偏好；拖动时只更新预览，避免控件在手指下跳动。 */
    fun saveStationDisplay(value: StationDisplay) {
        val display = value.bounded()
        stationDisplay = display
        prefs.edit().putInt("stationUiPercent", display.uiPercent)
            .putInt("stationFontPercent", display.fontPercent)
            .putInt("stationSplitOffset", display.splitOffset).apply()
    }

    /** 只在进入前台或网络切换后重试读取，不自动提交控制命令。 */
    fun foreground() {
        networkLost = false
        if (profile == null || page == Page.Verify || prompt != null) return
        alertsEnabled = Alerts.enabled(app, checkNotNull(profile).connection)
        if (busy) {
            refreshWhenIdle = true
            return
        }
        when {
            !online -> retry()
            stationHome -> refreshStation()
            !homeLoading -> refresh()
        }
    }

    /** 网络事件只标记失联，不清除尚未完成配对的设备密钥。 */
    fun networkUnavailable() {
        networkLost = true
        refreshWhenIdle = false
        offline()
    }

    /** 无网络时保留有时间戳的非敏感快照，清除管理员数据。 */
    fun offline() {
        online = false
        clearProtected()
        selected = null
        steps = emptyList()
        resources = null
        prompt = null
        command = null
    }

    /** 会话或实例变化时清空管理员界面、筛选条件与待确认命令。 */
    private fun clearProtected() {
        homeReads.cancel(clear = true)
        homeResources = null
        homeToday = null
        groupDetail = null
        privateAccounts = null
        editingGroup = ""
        botStatus = null
        traces = null
        dashboard = null
        devices = null
        controls = null
        usage = null
        incident = null
        selected = null
        steps = emptyList()
        command = null
        revokeId = ""
        confirmation = ""
        rawAuto = false
    }

    // --- 首次配对、换址与重新核对 --- //

    /** 三个入口都先验证实际证书，手输的一次性码留在本机等待显式确认。 */
    fun prepare(text: String, code: String? = null) = runAction {
        val existing = profile?.connection?.target
        val incoming = if (existing == null && code == null) decodePairing(text, System.currentTimeMillis()) else null
        val address = incoming?.target?.origin ?: canonicalOrigin(text)
        val inspected = withContext(Dispatchers.IO) { inspectServer(address, existing, incoming) }
        if (existing != null && inspected.target.pin == existing.pin) {
            connect(inspected)
        } else {
            manualCode = code.orEmpty()
            askFingerprint(inspected)
        }
    }

    /** 发现证书变更时只展示公开信息，禁止带上旧会话自动重试。 */
    private fun askFingerprint(next: Candidate) {
        pending = next
        candidate = next.target
        if (profile != null) offline()
        if (page != Page.Verify) stack.add(currentDestination())
        page = Page.Verify
    }

    /** 用户确认完整指纹后才提交密钥持有证明。 */
    fun confirm() = runAction {
        val next = checkNotNull(pending)
        if (profile == null) {
            withContext(Dispatchers.IO) { repo.bind(next, manualCode) }
            clearChallenge()
            ready()
        } else connect(next)
    }

    /** 忘记当前尚未提交的配对信息。 */
    private fun clearChallenge() {
        pending = null
        candidate = null
        manualCode = ""
    }

    /** 冷启动与断网恢复均只登录原实例，遇到换证进入单独的核对页面。 */
    private suspend fun connect(next: Candidate? = null) {
        homeReads.awaitIdle()
        try {
            withContext(Dispatchers.IO) { repo.reconnect(next) }
        } catch (_: CertificateChanged) {
            val old = checkNotNull(profile).connection.target
            askFingerprint(withContext(Dispatchers.IO) { inspectServer(old.origin, old) })
            return
        }
        clearChallenge()
        ready()
    }

    /** 登录后优先展示首页，再更新可用快照。 */
    private suspend fun ready() {
        profile = repo.profile
        // 冷启动已经打开首页，状态回执不能把用户从本地设置强制拉回去。
        if (!restoring) root(Page.Home)
        // 身份确认后还需读取当前实例的状态，失败时不可用旧快照发起控制操作。
        offline()
        readStatus()
        online = !networkLost
        profile = repo.profile
        val saved = checkNotNull(profile).connection
        alertsEnabled = Alerts.enabled(app,saved)
        val click = clicked
        clicked = null
        if (online && click != null && saved.scope() == click.first && alertsEnabled) {
            incidentId = click.second
            stack.add(Destination(Page.Home,query))
            page = Page.Incident
            loadPage()
        } else if (online) {
            // 签名登录后直接展示概览，更新检查仍只读取清单。
            updates.checkNow(false)
            if (stationHome) refreshStation() else if (page == Page.Home) loadOverview()
        }
    }

    /** 主动重连不会重复配对或执行上次未确认的写入。 */
    fun retry() = runAction { connect() }

    // --- 首页与运行概览 --- //

    /** 账号、今日统计和资源各自更新。自动返回首页复用近期采样，显式刷新仍可立即重读。 */
    private fun refreshStation(force: Boolean = false) {
        homeReads.load(Part.Resources, force, { repo.resources(includeTasks = false) }) { homeResources = it }
        homeReads.load(Part.Today, force, repo::today) { homeToday = it }
        homeReads.load(Part.Account, force, repo::accountStatus) { botStatus = it }
    }

    /** 普通采样故障只提示重试。身份、证书等错误仍进入原来的串行处理，防止清除身份与写入并行。 */
    private fun homeFailure(error: Exception) {
        val securityFailure = when (error) {
            is SSLException, is GeneralSecurityException, is CertificateChanged -> true
            is ServiceFailure -> error.status == 401 || error.status == 403 || error.code in setOf(
                "DEVICE_REVOKED", "ADMIN_REQUIRED", "CLIENT_UPGRADE_REQUIRED", "INSTANCE_MISMATCH", "IDENTITY_MISMATCH"
            )
            else -> false
        }
        if (securityFailure) runAction { throw error }
    }

    /** 完整状态只在登录或需要维护、协议和版本的页面读取。 */
    private suspend fun readStatus() {
        botStatus = withContext(Dispatchers.IO) { repo.refresh() }
        homeReads.received(Part.Account)
    }

    /** 完整运行概览也提供首页所需的今日数据。 */
    private suspend fun loadOverview() {
        dashboard = withContext(Dispatchers.IO) { repo.dashboard() }
        homeToday = dashboard?.today
        homeReads.received(Part.Today)
    }

    // --- 页面数据和管理操作 --- //

    /** 使用当前设备会话加载所在页面。 */
    private suspend fun loadPage() {
        when (page) {
            Page.Logs -> {
                val previous = if (polling && query.section == Section.Raw) traces?.result else null
                traces = withContext(Dispatchers.IO) { repo.logs(query, previous) }
            }
            Page.Resources -> {
                resources = withContext(Dispatchers.IO) { repo.resources() }
                homeResources = resources?.copy(tasks = emptyList())
                homeReads.received(Part.Resources)
            }
            Page.Detail -> selected?.let { steps = withContext(Dispatchers.IO) { repo.timeline(it.id) } }
            Page.Incident -> incident = withContext(Dispatchers.IO) { repo.incident(incidentId, 1) }
            Page.Groups -> readControls()
            Page.GroupDetail -> groupDetail = withContext(Dispatchers.IO) { repo.participation().group(editingGroup) }
            Page.PrivateDetail -> {
                readControls()
                privateAccounts = withContext(Dispatchers.IO) { repo.participation().accounts() }
            }
            Page.Devices -> devices = withContext(Dispatchers.IO) { repo.devices() }
            Page.Usage -> usage = withContext(Dispatchers.IO) { repo.usage(capability,usagePeriod) }
            Page.Control, Page.Home, Page.Today -> {
                readStatus()
                if (page != Page.Control) loadOverview()
                if (page == Page.Control) readControls()
            }
            else -> Unit
        }
    }

    /** 显式刷新，不对处于离线或确认中的控制动作发起重试。 */
    fun refresh() {
        if (busy || !online) return
        if (stationHome) {
            notice = ""
            refreshStation(force = true)
        } else runAction { loadPage() }
    }

    /** 前台轮询不弹出复核框，也不替换正在翻页或填写的筛选条件。 */
    fun tick() {
        if (!online || busy || prompt != null || !Alerts.foreground) return
        val reload = page == Page.Home || page == Page.Control || (page == Page.Logs && query.section == Section.Raw && rawAuto)
        val checking = operationId.isNotBlank() && page in listOf(Page.Control, Page.Groups, Page.PrivateDetail)
        if (!reload && !checking && !alertsEnabled) return
        if (stationHome) {
            // 定时器与手动刷新、页面返回共用有效期。通知签收不会阻塞菜单。
            refreshStation()
            if (alertsEnabled) homeReads.load(Part.Reminders, true, repo::reminders) {}
            return
        }
        polling = true
        runAction {
            if (alertsEnabled && !homeReads.pollingAlerts) withContext(Dispatchers.IO) { repo.reminders() }
            if (reload && online) loadPage() else if (checking && online) readControls()
        }
    }

    /** 更改日志栏目与分页时清理旧结果，返回详情时保留原筛选。 */
    fun search(next: Query) {
        if (busy || !online) return
        if (page != Page.Logs) {
            stack.add(currentDestination())
            page = Page.Logs
        }
        query = next
        traces = null
        refresh()
    }

    /** 按服务端返回的异常编号下钻，避免复用其他实例的详情。 */
    fun openIncident(id: String) {
        if (busy || !online || !id.matches(Regex("[a-f0-9]{24}"))) return
        incidentId = id
        incident = null
        navigate(Page.Incident)
        refresh()
    }

    /** 翻页和知悉都回读同一异常，知悉时清除旧列表。 */
    fun incidentPage(number: Int, known: Boolean = false) = runAction {
        if (!online || page != Page.Incident || incident?.getJSONObject("item")?.getString("id") != incidentId)
            return@runAction
        incident = withContext(Dispatchers.IO) { repo.incident(incidentId, number, known) }
        if (known) {
            dashboard = null
            if (query.section == Section.Incidents) traces = withContext(Dispatchers.IO) { repo.logs(query) }
        }
    }

    /** 单条复制由服务器产出脱敏文本。 */
    fun copyTrace(copy: (String) -> Unit) = runAction {
        val line = selected ?: return@runAction
        val text = withContext(Dispatchers.IO) { repo.copyTrace(line.id) }
        if (online) copy(text)
    }

    /** 单独切换能力或时间范围时保留另一项，先清除旧统计再按新条件请求。 */
    fun selectUsage(value: String = capability, period: UsagePeriod = usagePeriod) {
        if (busy || !online || (capability == value && usagePeriod == period)) return
        capability = value
        usagePeriod = period
        usage = null
        refresh()
    }

    // --- 系统提醒 --- //

    /** 用户显式启停提醒，拒绝授权时不登记任务。 */
    fun setAlerts(enable: Boolean) {
        val connection = profile?.connection ?: return
        if (enable && online && Alerts.allowed(app)) Alerts.enable(app, connection)
        else Alerts.stop(app,false)
        alertsEnabled = Alerts.enabled(app,connection)
        if (enable && !alertsEnabled) notice = "未开启提醒，请检查系统通知权限和网络"
        if (alertsEnabled) tick()
    }

    /** 通知点击只接收本实例的匿名编号，先重新登录再按管理权限读取。 */
    fun notification(scope: String, id: String) {
        if (!id.matches(Regex("[a-f0-9]{24}")) || !scope.matches(Regex("[a-f0-9]{64}"))) return
        if (profile != null && profile?.connection?.scope() != scope) return
        clicked = scope to id
        if (!busy && profile != null && page != Page.Verify && prompt == null) retry()
    }

    /** 详情返回时保留原列表。 */
    fun openTrace(line: TraceLine) {
        if (!online || busy) return
        selected = line
        steps = emptyList()
        // 分栏中连续点选不同消息共用同一个详情层级。
        if (page != Page.Detail) navigate(Page.Detail)
        refresh()
    }

    // --- 控制命令与断线回查 --- //

    /** 从管理列表进入单群编辑，首次成功读取前不展示可写表单。 */
    fun editGroup(id: String) {
        if (!online || busy || prompt != null || operationId.isNotEmpty() || !validGroupId(id)) return
        editingGroup = id
        groupDetail = null
        // 换群时只读取新群，返回一次仍能回到原列表。
        if (page == Page.GroupDetail) refresh() else navigate(Page.GroupDetail)
    }

    /** 提交明确确认的管理操作，界面只展示服务端重新读取的开关。 */
    fun changeGroup(id: String, draft: GroupDraft? = null, remove: Boolean = false) = runAction {
        if (!online || operationId.isNotEmpty() || !validGroupId(id)) return@runAction
        val original = groupDetail?.saved
        if (page == Page.GroupDetail && original?.id != id) return@runAction
        if (page != Page.GroupDetail && (page != Page.Groups || draft != null || remove)) return@runAction
        withContext(Dispatchers.IO) {
            val api = repo.participation()
            if (draft != null) api.save(checkNotNull(original), draft) else api.manage(id, remove)
        }
        // 直接回到管理列表；本次写入不因回读失败而重发。
        if (page == Page.GroupDetail) {
            groupDetail = null
            page = stack.removeLast().page
        }
        controls = null
        readControls()
        notice = when { remove -> "已移除群 $id"; draft == null -> "已添加群 $id"; else -> "群 $id 设置已保存" }
    }

    /** 只在私聊详情前台执行授权变更，保留全局私聊开关。 */
    fun changeAccount(id: String, remove: Boolean) = runAction {
        if (!online || page != Page.PrivateDetail || privateAccounts == null || operationId.isNotEmpty()) return@runAction
        privateAccounts = withContext(Dispatchers.IO) { repo.participation().accounts(id, remove) }
        notice = if (remove) "已移除私聊提取权限" else "已添加私聊提取权限"
    }

    /** 只查询当前设备的命令编号，配置冲突后必须由用户重新选择。 */
    private suspend fun readControls() {
        val id = operationId.ifBlank { null }
        controls = try {
            withContext(Dispatchers.IO) { repo.control(id = id) }
        } catch (failure: Exception) {
            // 不能保留可写的旧配置，读取失败后由页面提供重试入口。
            controls = null
            throw failure
        }
        val result = controls?.optJSONObject("operation")
        if (result == null && id != null) notice = "未查到操作回执，请核对实际状态"
        operationId = if (result?.getString("state") == "running") result.getString("id") else ""
    }

    /** 确认前固定目标值、配置版本及唯一操作编号。 */
    fun requestControl(action: String, label: String, value: Any? = null, group: String? = null) {
        if (busy || !online || prompt != null) return
        val state = controls
        if (state == null) { refresh(); return }
        if (operationId.isNotEmpty()) return
        if (action == "maintenance" && state.getBoolean("enabled") != profile?.snapshot?.maintenance) {
            notice = "维护状态已变化，请刷新后重新选择"
            return
        }
        command = JSONObject().put("action",action).put("revision",state.getString("revision"))
            .put("id",UUID.randomUUID().toString()).put("value",value).put("groupId",group)
        confirmation = label
        prompt = Prompt.Command
    }

    /** 撤销他机需明确确认，禁止此路径撤销本机。 */
    fun revoke(id: String, name: String) {
        if (!online || busy || prompt != null) return
        revokeId = id
        confirmation = name + " · " + id.take(10)
        prompt = Prompt.Revoke
    }

    /** 敏感操作只响应显式确认，退出本机和服务器解绑分开。 */
    fun acceptPrompt() {
        if (busy) return
        val action = prompt ?: return
        prompt = null
        runAction {
            when (action) {
                Prompt.Command -> {
                    val body = command ?: return@runAction
                    command = null
                    if (!online) return@runAction
                    operationId = body.getString("id")
                    controls = withContext(Dispatchers.IO) { repo.control(body, operationId) }
                    if (controls?.optJSONObject("operation")?.getString("state") != "running") operationId = ""
                    readStatus()
                }
                Prompt.Revoke -> if (online) devices = withContext(Dispatchers.IO) { repo.devices(revokeId) }
                Prompt.Debug -> if (online) {
                    val config = traces?.result?.getJSONObject("config") ?: return@runAction
                    withContext(Dispatchers.IO) { repo.debug(config) }
                    loadPage()
                }
                Prompt.Unbind, Prompt.Clear -> {
                    if (action == Prompt.Unbind && !online) return@runAction
                    homeReads.awaitIdle()
                    withContext(Dispatchers.IO) { if (action == Prompt.Unbind) repo.unbind() else repo.clearLocal() }
                    reset()
                }
            }
        }
    }

    /** 取消确认时丢弃尚未提交的操作。 */
    fun dismissPrompt() {
        prompt = null
        command = null
    }

    /** 清除旧实例的界面状态，防止下一台服务器看到旧信息。 */
    private fun reset() {
        clearChallenge()
        offline()
        profile = null
        secureFileError = false
        query = Query()
        operationId = ""
        clicked = null
        alertsEnabled = false
        command = null
        root(Page.Welcome)
    }

    // --- 错误与互斥 --- //

    /** 单一任务保证写入顺序，并避免旋转、重复轻点造成重复配对。 */
    private fun runAction(work: suspend () -> Unit) {
        if (busy) return
        homeReads.cancel()
        busy = true
        if (!polling) notice = ""
        viewModelScope.launch {
            try { work() }
            catch (error: CancellationException) { throw error }
            catch (error: ServiceFailure) { serverFailure(error) }
            catch (_: CertificateChanged) { notice = "证书指纹不一致，未提交配对码。请重新核对受信页面。" }
            catch (error: ClientFailure) { notice = error.messageForUser }
            catch (_: SSLException) { offline(); notice = "证书或主机名校验失败，连接已停止。请检查地址和证书。" }
            catch (_: java.security.cert.CertificateNotYetValidException) { offline(); notice = "证书尚未生效，请检查手机时间后重试。" }
            catch (_: java.security.cert.CertificateExpiredException) { offline(); notice = "证书已过期，请联系维护者换证后重新核对。" }
            catch (_: GeneralSecurityException) { offline(); notice = "密钥或证书不可用，已停止连接。" }
            catch (_: IOException) { offline(); notice = "连接中断，请检查网络和服务器地址后重试。" }
            catch (_: Exception) { notice = "数据格式不符，请核对配对信息和控制台版本。" }
            finally {
                profile = repo.profile
                if (page == Page.Verify && profile?.connection?.pending == true) {
                    clearChallenge()
                    root(Page.Home)
                }
                // 断网期间迟到的读请求不能重新启用写操作。
                if (networkLost) offline()
                polling = false
                busy = false
                if (clicked != null && online && page != Page.Verify && prompt == null) {
                    clicked?.let { if (it.first == profile?.connection?.scope()) retry() else clicked = null }
                } else if (refreshWhenIdle) {
                    refreshWhenIdle = false
                    foreground()
                }
            }
        }
    }

    /** 使用稳定错误码解释状态，绝不展示服务端原文、配对码或令牌。 */
    private suspend fun serverFailure(error: ServiceFailure) {
        when (error.code) {
            "DEVICE_REVOKED" -> {
                offline()
                homeReads.awaitIdle()
                withContext(Dispatchers.IO) { repo.clearLocal() }
                reset()
                notice = "设备未登记或授权已撤销，请重新配对。"
            }
            "ADMIN_REQUIRED" -> {
                clearProtected()
                if (page == Page.Detail) page = stack.removeLastOrNull()?.page ?: Page.Logs
                if (!polling) notice = "服务器未授权此设备操作，请检查配对状态和控制台版本。"
            }
            "CONFIG_CHANGED", "CONTROL_BUSY", "OPERATION_CONFLICT" -> {
                operationId = ""
                controls = null
                notice = if (error.code == "CONTROL_BUSY") "其他设备正在操作，请稍后刷新" else "配置已变化，请刷新并重新确认"
            }
            "FINGERPRINT_MISMATCH" -> notice = "证书指纹不一致，请重新核对"
            "INSTANCE_MISMATCH", "IDENTITY_MISMATCH" -> { offline(); notice = "服务器或设备身份已变化，请重新核对" }
            "PAIRING_INVALID", "PAIRING_USED" -> notice = "配对码失效或已使用，请重新生成"
            "DEVICE_LIMIT" -> notice = "授权设备已达到上限"
            "CLIENT_UPGRADE_REQUIRED" -> { offline(); notice = "请先升级莲莲控制台客户端" }
            else -> notice = when (error.status) {
                401 -> { offline(); "登录已过期，请重新连接" }
                400 -> "设置无效，请核对账号、群号、人格或概率后再试"
                404 -> when (page) {
                    Page.Incident, Page.Detail -> "记录已清理或不存在"
                    Page.GroupDetail -> "群已移除或服务端不支持群详情，请返回列表核对"
                    else -> "服务端缺少当前功能，请升级控制台"
                }
                429 -> "验证失败次数过多，请稍后再试"
                else -> "服务暂不可用，请稍后再试"
            }
        }
    }
}
