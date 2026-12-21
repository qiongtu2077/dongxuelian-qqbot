package app.lian.mobile

import android.app.Application
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.lian.mobile.auth.*
import app.lian.mobile.auth.Target
import app.lian.mobile.data.*
import java.io.IOException
import java.security.GeneralSecurityException
import javax.net.ssl.SSLException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class Page(val label: String) {
    Welcome("莲莲控制台"), Paste("粘贴配对信息"), Manual("手动配对"), Verify("核对证书指纹"),
    Home("莲莲控制台"), Control("控制"), Logs("消息追踪"), Resources("资源"), More("其他"),
    About("关于莲莲控制台"), Server("服务器连接"), Address("修改服务器地址"), Detail("消息详情"), Appearance("外观与主题")
}

enum class Appearance(val text: String) { System("跟随系统"), Light("浅色"), Dark("深色") }
enum class Prompt { Unlock, Maintenance, Unbind, Clear }

val mainPages = listOf(Page.Home, Page.Control, Page.Logs, Page.Resources, Page.More)

/** 单一前台操作与页面栈，网络请求不在主线程执行，敏感数据不进入可保存的界面状态。 */
class BoardModel(application: Application) : AndroidViewModel(application) {
    private val repo = BoardRepository(application)
    private val prefs = application.getSharedPreferences("appearance", Context.MODE_PRIVATE)
    private val stack = mutableListOf<Page>()
    private var pending: Candidate? = null
    private var manualCode = ""
    private var maintenanceTarget: Boolean? = null
    private var networkLost = false
    private var refreshWhenIdle = false
    var page by mutableStateOf(Page.Welcome)
        private set
    var appearance by mutableStateOf(Appearance.entries.first { it.name == prefs.getString("theme", "System") })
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
                if (!networkLost) connect()
            }
        }
    }

    // --- 导航与界面生命周期 --- //

    /** 切换主栏目，以当前页面为新返回根。 */
    private fun root(destination: Page) {
        stack.clear()
        page = destination
    }

    /** 进入一级或详情页面，按需读取当前栏数据。 */
    fun navigate(destination: Page) {
        if (busy || prompt != null) return
        notice = ""
        if (destination in mainPages) root(destination)
        else { stack.add(page); page = destination }
        if (online && destination in listOf(Page.Logs, Page.Resources)) refresh()
    }

    /** 离开确认页时销毁未提交配对信息。 */
    fun back() {
        if (busy) return
        if (page == Page.Verify) clearChallenge()
        notice = ""
        page = stack.removeLastOrNull() ?: if (profile != null) Page.Home else Page.Welcome
    }

    /** 存储纯界面偏好，不存放任何身份材料。 */
    fun chooseAppearance(value: Appearance) {
        appearance = value
        prefs.edit().putString("theme", value.name).apply()
    }

    /** 只在进入前台或网络切换后重试读取，不自动提交控制命令。 */
    fun foreground() {
        networkLost = false
        if (profile == null || page == Page.Verify || prompt != null) return
        if (busy) {
            refreshWhenIdle = true
            return
        }
        if (!online) retry() else refresh()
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
        traces = null
        selected = null
        steps = emptyList()
        resources = null
        prompt = null
        maintenanceTarget = null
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
        if (page != Page.Verify) stack.add(page)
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
        root(Page.Home)
        // 身份确认后还需读取当前实例的状态，失败时不可用旧快照发起控制操作。
        offline()
        withContext(Dispatchers.IO) { repo.refresh() }
        online = !networkLost
    }

    /** 主动重连不会重复配对或执行上次未确认的写入。 */
    fun retry() = runAction { connect() }

    // --- 页面数据和管理操作 --- //

    /** 刷新当前栏目，日志和资源只存在于内存。 */
    fun refresh() = runAction {
        if (!online) return@runAction
        when (page) {
            Page.Logs -> traces = withContext(Dispatchers.IO) { repo.traces() }
            Page.Resources -> resources = withContext(Dispatchers.IO) { repo.resources() }
            Page.Detail -> selected?.let { steps = withContext(Dispatchers.IO) { repo.timeline(it.id) } }
            else -> withContext(Dispatchers.IO) { repo.refresh() }
        }
    }

    /** 详情返回时保留原列表。 */
    fun openTrace(line: TraceLine) {
        if (!online || busy) return
        selected = line
        steps = emptyList()
        navigate(Page.Detail)
        refresh()
    }

    /** 管理员口令只用于这一次复核，通过后需要用户再次确认写入。 */
    fun unlock(password: String) {
        if (busy || !online) return
        prompt = null
        runAction {
            withContext(Dispatchers.IO) { repo.verify(password) }
            if (page == Page.Logs) traces = withContext(Dispatchers.IO) { repo.traces() }
            if (page == Page.Detail) selected?.let { steps = withContext(Dispatchers.IO) { repo.timeline(it.id) } }
            if (maintenanceTarget != null) prompt = Prompt.Maintenance
        }
    }

    /** 控制页以已读到的状态为准，弹窗中提示影响范围。 */
    fun requestMaintenance() {
        if (!online || busy) return
        maintenanceTarget = !(profile?.snapshot?.maintenance ?: return)
        prompt = Prompt.Maintenance
    }

    /** 敏感操作只响应显式确认，退出本机和服务器解绑分开。 */
    fun acceptPrompt() {
        val action = prompt
        prompt = null
        runAction {
            when (action) {
                Prompt.Maintenance -> {
                    val target = maintenanceTarget ?: return@runAction
                    if (!online) return@runAction
                    withContext(Dispatchers.IO) { repo.maintenance(target) }
                    maintenanceTarget = null
                    notice = "维护状态已更新"
                }
                Prompt.Unbind, Prompt.Clear -> {
                    if (action == Prompt.Unbind && !online) return@runAction
                    withContext(Dispatchers.IO) { if (action == Prompt.Unbind) repo.unbind() else repo.clearLocal() }
                    reset()
                }
                else -> Unit
            }
        }
    }

    /** 取消复核时一并取消排队的维护意图。 */
    fun dismissPrompt() {
        prompt = null
        maintenanceTarget = null
    }

    /** 清除旧实例的界面状态，防止下一台服务器看到旧信息。 */
    private fun reset() {
        clearChallenge()
        offline()
        profile = null
        secureFileError = false
        maintenanceTarget = null
        root(Page.Welcome)
    }

    // --- 错误与互斥 --- //

    /** 单一任务保证写入顺序，并避免旋转、重复轻点造成重复配对。 */
    private fun runAction(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        notice = ""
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
                busy = false
                if (refreshWhenIdle) {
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
                withContext(Dispatchers.IO) { repo.clearLocal() }
                reset()
                notice = "设备未登记或授权已撤销，请重新配对。"
            }
            "ADMIN_REQUIRED" -> { traces = null; steps = emptyList(); prompt = Prompt.Unlock }
            "ADMIN_PASSWORD_INCORRECT" -> { dismissPrompt(); notice = "管理员密码不正确" }
            "FINGERPRINT_MISMATCH" -> notice = "证书指纹不一致，请重新核对"
            "INSTANCE_MISMATCH", "IDENTITY_MISMATCH" -> { offline(); notice = "服务器或设备身份已变化，请重新核对" }
            "PAIRING_INVALID", "PAIRING_USED" -> notice = "配对码失效或已使用，请重新生成"
            "DEVICE_LIMIT" -> notice = "授权设备已达到上限"
            "CLIENT_UPGRADE_REQUIRED" -> { offline(); notice = "请先升级莲莲控制台客户端" }
            else -> notice = when (error.status) {
                401 -> { offline(); "登录已过期，请重新连接" }
                404 -> "服务端缺少当前功能，请升级控制台"
                429 -> "验证失败次数过多，请稍后再试"
                else -> "服务暂不可用，请稍后再试"
            }
        }
    }
}
