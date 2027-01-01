package app.lian.mobile.auth

import android.os.Build
import app.lian.mobile.BuildConfig
import org.json.JSONObject

// --- 地址和证书核对 --- //

class Candidate(val target: Target, val transport: Transport, val request: PairRequest? = null)

/** 仅请求公开身份，指纹冲突时不传送配对凭据或旧会话。 */
fun inspectServer(origin: String, expected: Target? = null, pairing: PairRequest? = null): Candidate {
    val transport = Transport(origin, probeCertificate(origin), pairing?.target?.pin)
    val info = try { transport.request("mobile/info") } catch (error: ServiceFailure) {
        if (error.status == 404) throw ClientFailure("服务器缺少通用设备接口，请先升级控制台")
        throw error
    }
    val target = parseTarget(origin, info)
    if (target.pin != transport.pin) throw ClientFailure("服务器报告的指纹与实际证书不符，已停止连接")
    if (expected != null && target.instance != expected.instance) throw ClientFailure("服务器实例已变化，请先解绑再重新配对")
    if (pairing != null && target.instance != pairing.target.instance) throw ClientFailure("配对信息中的服务器实例不一致")
    return Candidate(target.copy(name = pairing?.target?.name ?: expected?.name ?: target.name), transport, pairing)
}

/** 手输时在用户核对后才用一次性码查询签名参数，绝不把码附在网址中。 */
fun manualRequest(candidate: Candidate, input: String): PairRequest {
    val target = candidate.target
    val code = input.trim()
    if (!code.matches(Regex("[a-zA-Z0-9_-]{43}"))) throw ClientFailure("请填写网页显示的完整一次性码")
    val data = candidate.transport.request("mobile/pairing-info", identityBody(target).put("code", code))
    checkProtocol(data.getInt("protocol"))
    require(data.getString("instanceId") == target.instance && data.getString("fingerprint") == target.pin)
    return PairRequest(target, code, data.getString("pairingId"), data.getLong("expiresAt"))
}

/** 仅供用户已完成完整指纹核对的流程提交。 */
private fun identityBody(target: Target): JSONObject = JSONObject().put("protocol", PROTOCOL)
    .put("fingerprint", target.pin).put("instanceId", target.instance).put("confirmFingerprint", true)

// --- 设备证明与续期 --- //

/** 一个对象只对应一台服务器和当前手机，禁止跨实例复用凭据。 */
class DeviceClient(private val target: Target, private val signer: DeviceSigner, private val transport: Transport) {
    private var session: Session? = null
    private var settingsSession: Session? = null

    init {
        require(target.origin == transport.origin && target.pin == transport.pin)
    }

    /** 同身份恢复时只走新挑战，不能从重复的配对响应中取得新令牌。 */
    fun pair(request: PairRequest) {
        val expires = request.expires
        val pairingId = request.pairingId
        require(request.target == target)
        if (expires <= System.currentTimeMillis()) throw ClientFailure("配对码已过期，请重新生成")
        val signature = signer.sign("pair", target.instance, pairingId, expires, target.pin, signer.id, request.code)
        val body = identityBody(target).put("pairingId", pairingId).put("code", request.code)
            .put("publicKey", signer.publicKey).put("signature", signature)
            .put("name", Build.MODEL.take(80)).put("version", BuildConfig.VERSION_NAME)
        val result = transport.request("mobile/pair", body)
        if (result.optBoolean("recover")) {
            checkProtocol(result.getInt("protocol"))
            require(result.getString("deviceId") == signer.id && result.getString("instanceId") == target.instance)
            login()
        } else session = readSession(result, target, signer.id)
    }

    /** 逐项核查挑战的服务器、设备、用途与时效后才请求系统签名。 */
    fun login() {
        session = authenticate("login")
    }

    /** 仅在用户打开工具后使用设备密钥另签短期挑战，不向页面提供登录材料。 */
    internal fun tools(): ToolSession {
        // 同一设备只保留一个工具会话，进入网页时丢弃之前的管理凭据。
        settingsSession = null
        return ToolSession(target, signer.id, transport.toolNetwork()) { authenticate("tools") }
    }

    /** 仅为原生群详情和私聊名单签发短期工具权限，写入失败不重放。 */
    internal fun participation(path: String, body: JSONObject?, method: String): JSONObject {
        if ((settingsSession?.expires ?: 0L) <= System.currentTimeMillis() + 30_000L) {
            settingsSession = authenticate("tools")
        }
        return try {
            transport.request(path, body, checkNotNull(settingsSession).token, method)
        } catch (failure: ServiceFailure) {
            if (failure.status == 401) settingsSession = null
            throw failure
        }
    }

    /** 挑战的用途必须和本地发起的操作一致。 */
    private fun authenticate(purpose: String): Session {
        val body = JSONObject().put("instanceId", target.instance).put("deviceId", signer.id)
        if (purpose == "tools") body.put("purpose", purpose)
        val row = transport.request("mobile/challenge", body)
        if (purpose == "tools" && row.getString("purpose") != purpose) throw ClientFailure("请先升级服务器控制台，再使用内置工具")
        val signature = signChallenge(row, target, signer, System.currentTimeMillis(), purpose)
        body.put("challengeId", row.getString("id")).put("signature", signature).put("version", BuildConfig.VERSION_NAME)
        val result = transport.request("mobile/authenticate", body)
        if (purpose == "tools" && !result.optBoolean("tools")) throw ClientFailure("服务器未授予工具权限")
        return readSession(result, target, signer.id)
    }

    /** 并行读取只共用一次登录挑战。业务请求不占锁，慢采样不会挡住其他入口。 */
    @Synchronized
    private fun activeSession(): Session {
        if ((session?.expires ?: 0) <= System.currentTimeMillis() + 30_000L) login()
        return checkNotNull(session)
    }

    /** 主动续期。意外失效时只允许重试一次只读请求，写入不自动重放。 */
    fun call(path: String, body: JSONObject? = null, method: String = if (body == null) "GET" else "POST"): JSONObject {
        val used = activeSession()
        return try {
            transport.request(path, body, used.token, method)
        } catch (failure: ServiceFailure) {
            if (failure.status != 401) throw failure
            // 较慢的旧请求可能在其他请求已续期后才收到 401，不能清空新会话。
            synchronized(this) { if (session === used) session = null }
            if (method != "GET") throw failure
            transport.request(path, token = activeSession().token)
        }
    }
}

/** 不接受其他用途、其他服务器或已过期的登录挑战。 */
fun signChallenge(row: JSONObject, target: Target, signer: DeviceSigner, now: Long, purpose: String = "login"): String {
    checkProtocol(row.getInt("protocol"))
    if (row.getString("purpose") != purpose || row.getString("instanceId") != target.instance ||
        row.getString("deviceId") != signer.id || row.getString("fingerprint") != target.pin ||
        row.getLong("expiresAt") <= now) throw ClientFailure("登录挑战已失效，请检查时间与服务器身份")
    return signer.sign(purpose, target.instance, signer.id, row.getString("id"),
        row.getString("nonce"), row.getLong("expiresAt"), target.pin)
}
