package app.lian.mobile.auth

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/** 只收取尚未受信的服务器公开证书，握手一律拒绝，不发送 HTTP 数据。 */
private class CertificateReader : X509TrustManager {
    var leaf: X509Certificate? = null
    /** 保留证书供核对，明确中止未认证连接。 */
    override fun checkServerTrusted(chain: Array<X509Certificate>, type: String) {
        leaf = chain.firstOrNull()
        throw CertificateException("verification required")
    }
    /** 探测连接不会用作服务器。 */
    override fun checkClientTrusted(chain: Array<X509Certificate>, type: String): Unit = throw CertificateException()
    /** 不自动接受任何签发机构。 */
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

// --- 未信任阶段与受信连接 --- //

/** 确认前只探测公开证书。随后以此张自签证书为唯一信任锚做严格主机名验证。 */
fun probeCertificate(origin: String): X509Certificate {
    val url = URL(canonicalOrigin(origin))
    val reader = CertificateReader()
    val context = SSLContext.getInstance("TLS").apply { init(null, arrayOf(reader), null) }
    val port = if (url.port == -1) 443 else url.port
    val host = url.host.removePrefix("[").removeSuffix("]")
    Socket().use { raw ->
        raw.connect(InetSocketAddress(host, port), 6000)
        (context.socketFactory.createSocket(raw, host, port, true) as SSLSocket).use { tls ->
            tls.soTimeout = 7000
            try { tls.startHandshake() }
            catch (error: SSLException) { if (reader.leaf == null) throw error }
        }
    }
    val cert = reader.leaf ?: throw ClientFailure("未取得服务器证书")
    cert.checkValidity()
    cert.verify(cert.publicKey)
    return cert
}

/** 每次握手核对整张证书并使用平台标准信任管理器，拒绝同密钥重新签发的不同证书。 */
private class PinnedTrust(cert: X509Certificate) : X509TrustManager {
    private val expected = cert.encoded
    private val delegate: X509TrustManager
    init {
        val store = KeyStore.getInstance(KeyStore.getDefaultType())
        store.load(null, null)
        store.setCertificateEntry("server", cert)
        val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        factory.init(store)
        delegate = factory.trustManagers.filterIsInstance<X509TrustManager>().single()
    }
    /** 服务端换证后必须重新核对，禁止接受未确认的新证书。 */
    override fun checkServerTrusted(chain: Array<X509Certificate>, type: String) {
        val leaf = chain.firstOrNull() ?: throw CertificateException()
        if (!leaf.encoded.contentEquals(expected)) throw CertificateException("certificate changed")
        leaf.checkValidity()
        delegate.checkServerTrusted(chain, type)
    }
    /** 客户端身份校验仍交回系统。 */
    override fun checkClientTrusted(chain: Array<X509Certificate>, type: String) =
        delegate.checkClientTrusted(chain, type)
    /** 只暴露当前证书的信任锚。 */
    override fun getAcceptedIssuers(): Array<X509Certificate> = delegate.acceptedIssuers
}

/** 为每个服务器单独固定证书，跨地址跳转和明文远程连接一律拒绝。 */
class Transport(val origin: String, cert: X509Certificate, expectedPin: String?) {
    val pin = digest(cert.encoded)
    private val trust = PinnedTrust(cert)
    private val factory: SSLSocketFactory
    init {
        require(origin == canonicalOrigin(origin))
        if (expectedPin != null && pin != expectedPin) throw CertificateChanged()
        factory = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }.socketFactory
    }

    /** 工具资源与扫码桌面复用配对证书，禁止跨站跳转和自动重放写入。 */
    internal fun toolNetwork() = OkHttpClient.Builder()
        .sslSocketFactory(factory, trust).followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS).build()

    /** 调用固定业务路径，凭据只通过请求头或 POST 体传递，限制返回体大小。 */
    fun request(path: String, data: JSONObject? = null, token: String? = null, method: String = if (data == null) "GET" else "POST"): JSONObject {
        val connection = URL("$origin/dashboard/api/$path").openConnection() as HttpsURLConnection
        try {
            connection.sslSocketFactory = factory
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 6000
            connection.readTimeout = 10000
            connection.requestMethod = method
            connection.setRequestProperty("Connection", "close")
            token?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
            if (data != null) {
                val bytes = data.toString().toByteArray()
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(bytes) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val result = stream?.use { input ->
                val output = ByteArrayOutputStream()
                val chunk = ByteArray(8192)
                while (true) {
                    val n = input.read(chunk)
                    if (n < 0) break
                    if (output.size() + n > 2 * 1024 * 1024) throw IOException("response too large")
                    output.write(chunk, 0, n)
                }
                val text = output.toString("UTF-8")
                if (text.trimStart().startsWith("{")) JSONObject(text) else null
            }
            if (status !in 200..299) throw ServiceFailure(status, result?.optString("code").orEmpty())
            return result ?: throw ClientFailure("请检查服务器地址和控制台版本")
        } finally {
            connection.disconnect()
        }
    }
}
