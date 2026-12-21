package app.lian.mobile.auth

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.security.MessageDigest
import java.security.Signature
import java.security.KeyPair
import java.util.Base64
import java.util.Locale

const val PROTOCOL = 1
const val OLD_KEY = "lian-mobile-v1"
const val KEY_PREFIX = "lian-mobile-v2-"
const val PROFILE_VERSION = 1

// --- 服务端标识和输入边界 --- //

class ClientFailure(val messageForUser: String) : Exception(messageForUser)
class CertificateChanged : Exception()
class ServiceFailure(val status: Int, val code: String) : Exception()

data class Target(val origin: String, val instance: String, val pin: String, val name: String)
class PairRequest(val target: Target, val code: String, val pairingId: String, val expires: Long)
data class Connection(val target: Target, val alias: String, val deviceId: String, val pending: Boolean)
class Session(val token: String, val expires: Long)

/** 仅接受控制台 HTTPS 根地址和标准入口，保留自定义端口。 */
fun canonicalOrigin(raw: String): String {
    val text = raw.trim()
    if (text.length !in 1..512) throw ClientFailure("请填写服务器地址")
    val uri = try { URI(if ("://" in text) text else "https://$text") }
        catch (_: java.net.URISyntaxException) { throw ClientFailure("服务器地址格式不正确") }
    val host = uri.host
    if (!uri.scheme.equals("https", true) || host.isNullOrBlank() || '%' in host ||
        uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null ||
        uri.rawPath !in listOf("", "/", "/dashboard", "/dashboard/") ||
        (uri.port != -1 && uri.port !in 1..65535) || uri.rawAuthority.endsWith(":")) {
        throw ClientFailure("请使用 HTTPS 根地址或 /dashboard/，不要携带账号、参数或片段")
    }
    val port = if (uri.port == -1 || uri.port == 443) "" else ":${uri.port}"
    return "https://${host.lowercase(Locale.ROOT)}$port"
}

/** 按第四阶段契约对字节求完整小写摘要。 */
fun digest(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes)
    .joinToString("") { "%02x".format(it.toInt() and 255) }

/** 将完整指纹分为便于逐组核对的四位短串。 */
fun displayPin(pin: String): String = pin.uppercase(Locale.ROOT).chunked(4).joinToString(" ")

/** 区分客户端过旧和服务端过旧，防止误用不兼容的配对协议。 */
fun checkProtocol(version: Int, minimum: Int = 1) {
    if (minimum > PROTOCOL || version > PROTOCOL) throw ClientFailure("请先升级莲莲控制台客户端")
    if (version < PROTOCOL) throw ClientFailure("请先升级服务器控制台")
}

/** 公共信息和二维码都使用同一份服务器身份结构。 */
fun parseTarget(origin: String, data: JSONObject): Target {
    checkProtocol(data.getInt("protocol"), data.getInt("minClientProtocol"))
    val id = data.getString("instanceId")
    val name = data.getString("name")
    val pin = data.getString("fingerprint")
    require(id.matches(Regex("[a-f0-9-]{36}")) && pin.matches(Regex("[a-f0-9]{64}")))
    require(name.length in 1..80 && name.none { it.isISOControl() })
    return Target(origin, id, pin, name)
}

/** 扫码与粘贴共用严格解析，配对码不会进入网址、日志或持久化配置。 */
fun decodePairing(text: String, now: Long): PairRequest {
    if (text.length !in 1..4096) throw ClientFailure("请使用完整的配对信息")
    val data = JSONObject(text)
    val target = parseTarget(canonicalOrigin(data.getString("address")), data)
    val code = data.getString("code")
    val id = data.getString("pairingId")
    val expires = data.getLong("expiresAt")
    require(code.matches(Regex("[A-Za-z0-9_-]{43}")) && id.matches(Regex("[a-f0-9]{32}")))
    if (expires <= now) throw ClientFailure("配对码已过期，请重新生成")
    return PairRequest(target, code, id, expires)
}

// --- 签名与单次会话 --- //

/** 设备标识取 SPKI 的 Base64 文本摘要。旧设备继续使用原 RSA 密钥。 */
class DeviceSigner(private val pair: KeyPair) {
    val publicKey: String = Base64.getEncoder().encodeToString(pair.public.encoded)
    val id = digest(publicKey.toByteArray())

    /** 签名使用紧凑的协议数组，返回裸签名，不带 SSH 封装。 */
    fun sign(purpose: String, vararg values: Any): String {
        val data = JSONArray().put(PROTOCOL).put("lianboard").put(purpose)
        values.forEach { data.put(it) }
        val algorithm = when (pair.public.algorithm) {
            "EC" -> "SHA256withECDSA"
            "RSA" -> "SHA256withRSA"
            else -> throw ClientFailure("此设备的密钥类型不受支持")
        }
        val signature = Signature.getInstance(algorithm)
        signature.initSign(pair.private)
        signature.update(data.toString().replace("\\/", "/").toByteArray())
        return Base64.getEncoder().encodeToString(signature.sign())
    }
}

/** 会话只留在内存中，冷启动和临近过期时用设备身份重新换取。 */
fun readSession(result: JSONObject, target: Target, id: String): Session {
    checkProtocol(result.getInt("protocol"))
    if (result.getString("instanceId") != target.instance || result.getString("deviceId") != id)
        throw ClientFailure("设备或服务器身份不一致")
    val token = result.getString("token")
    require(token.matches(Regex("[A-Za-z0-9_-]{43}")))
    return Session(token, result.getLong("expiresAt"))
}
