package app.lian.mobile.update

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.URI
import java.security.MessageDigest
import java.time.LocalDate
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

private const val MAX_APK = 128L * 1024 * 1024
private const val MAX_INDEX = 64L * 1024
data class Release(val code: Long, val name: String, val date: String, val notes: String,
                   val bytes: Long, val sha256: String, val apk: URI)

// --- 发行来源与清单 --- //

/** 下载地址只从构建指定的清单路径推导，清单不能指定其他源。 */
open class ReleaseSource(val manifest: URI) {
    init {
        require(manifest.scheme == "https" && !manifest.host.isNullOrEmpty() && manifest.userInfo == null &&
            manifest.fragment == null && manifest.query == null && manifest.port in -1..65535 && manifest.port != 0)
    }

    /** GitHub 的发行资产可跳转到其下载域名，自建源仅允许同源跳转。 */
    fun redirect(current: URI, location: String): URI {
        val next = current.resolve(location)
        require(next.scheme == "https" && next.host != null && next.userInfo == null && next.fragment == null)
        val github = manifest.host == "github.com" && manifest.port == -1 &&
            next.host in setOf("release-assets.githubusercontent.com","objects.githubusercontent.com") && next.port == -1
        require(next.rawAuthority == manifest.rawAuthority || github)
        return next
    }

    /** 严格检查整数范围和展示字段，拒绝把字符串及小数当作包大小或版本号。 */
    fun parse(text: String): Release {
        val row = JSONObject(text)
        val code = row.get("code")
        val bytes = row.get("bytes")
        require((code is Int || code is Long) && (bytes is Int || bytes is Long))
        val result = Release(row.getLong("code"), row.get("name") as String, row.get("date") as String,
            row.get("notes") as String, row.getLong("bytes"), row.get("sha256") as String, manifest.resolve("LianBoard.apk"))
        require(result.code in 1..2100000000L && result.bytes in 1..MAX_APK)
        require(result.name.isNotBlank() && result.name.length <= 80 && result.name.none { it.isISOControl() })
        require(result.notes.isNotBlank() && result.notes.length <= 4096)
        require(LocalDate.parse(result.date).toString() == result.date && result.sha256.matches(Regex("[a-f0-9]{64}")))
        return result
    }

    /** 只读公开发行文件，使用系统信任链，不使用机器人会话和指纹。 */
    open fun fetch(uri: URI, limit: Long, consume: (InputStream) -> Unit) {
        var next = uri
        repeat(5) {
            val request = next.toURL().openConnection() as HttpsURLConnection
            request.connectTimeout = 8000
            request.readTimeout = 15000
            request.instanceFollowRedirects = false
            request.useCaches = false
            request.setRequestProperty("Accept-Encoding","identity")
            try {
                when (request.responseCode) {
                    200 -> {
                        check(request.contentLengthLong <= limit)
                        request.inputStream.use(consume)
                        return
                    }
                    301,302,303,307,308 -> next = redirect(next,checkNotNull(request.getHeaderField("Location")))
                    else -> error("发行文件不可用")
                }
            } finally { request.disconnect() }
        }
        error("跳转次数过多")
    }

    /** 在解码前限制清单体积，分块传输也执行相同限制。 */
    fun read(): Release {
        val data = ByteArrayOutputStream()
        fetch(manifest, MAX_INDEX) { input ->
            val chunk = ByteArray(4096)
            while (true) {
                val size = input.read(chunk)
                if (size < 0) break
                check(data.size() + size <= MAX_INDEX)
                data.write(chunk,0,size)
            }
        }
        return parse(data.toString("UTF-8"))
    }
}

// --- 安装前校验 --- //

/** 边下载边核对长度和摘要，中途取消或连接断开不产生可安装文件。 */
fun verifiedCopy(input: InputStream, output: OutputStream, release: Release, progress: (Long) -> Unit) {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(65536)
    var total = 0L
    while (true) {
        val size = input.read(buffer)
        if (size < 0) break
        total += size
        check(total <= release.bytes)
        progress(total)
        digest.update(buffer,0,size)
        output.write(buffer,0,size)
    }
    require(total == release.bytes && digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) } == release.sha256)
}
