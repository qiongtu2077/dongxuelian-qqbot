package app.lian.mobile.auth

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.OutputStream
import java.net.URLEncoder

/** 短期工具会话仅由本机网络层持有，页面只能访问指定的应用资源。 */
internal class ToolSession(
    private val target: Target,
    deviceId: String,
    private val network: OkHttpClient,
    private val authenticate: () -> Session
) {
    private var session: Session? = null
    @Volatile private var closed = false
    private val base = digest((target.instance + target.pin + deviceId).toByteArray()).take(32)
    val host = "board-$base.invalid"
    val napcat = "qq-$base.invalid"

    // --- 请求边界与续期 --- //

    /** 控制台与独立的 QQ 登录工具按来源划分请求范围。 */
    fun allowed(site: String, path: String): Boolean {
        if (!path.startsWith('/') || path.contains('\\') || encodedSeparator.containsMatchIn(path) ||
            path.split('/').any { it == ".." || it == "." }) return false
        return when (site) {
            host -> path.startsWith("/dashboard/") || path.startsWith("/agent/")
            napcat -> path.startsWith("/webui/") || path.startsWith("/api/")
            else -> false
        }
    }

    private val encodedSeparator = Regex("%(2e|2f|5c)", RegexOption.IGNORE_CASE)

    /** 并发加载多份脚本时仅发起一个设备挑战，避免令牌互相覆盖。 */
    @Synchronized
    private fun credential(): String {
        check(!closed)
        if ((session?.expires ?: 0) <= System.currentTimeMillis() + 30_000) session = authenticate()
        check(!closed)
        return checkNotNull(session).token
    }

    /** 仅拼接已经核验的站内路径，不接受页面给出的主机、身份头、Cookie 或跳转。 */
    fun fetch(site: String, path: String, query: String?, method: String, body: RequestBody?, range: String?): Response {
        require(allowed(site,path))
        val url = target.origin + path + (query?.let { "?$it" } ?: "")
        val request = Request.Builder().url(url).method(method, body)
        if (range != null) request.header("Range",range)
        val token = credential()
        val response = network.newCall(request.header("Authorization","Bearer $token").build()).execute()
        if (response.code == 401) {
            synchronized(this) { if (session?.token == token) session = null }
        }
        return response
    }

    /** 服务器校验工作区范围后，将下载内容直接复制到用户选定的文档。 */
    fun download(path: String, output: OutputStream) {
        val query = "path=" + URLEncoder.encode(path,"UTF-8")
        fetch(host,"/dashboard/api/agent/file/download",query,"GET",null,null).use { response ->
            check(response.isSuccessful && response.header("Content-Type") == "application/octet-stream")
            checkNotNull(response.body).byteStream().copyTo(output)
        }
    }

    /** 只连接本实例的扫码桌面，票据还需要服务器验证设备归属和有效期。 */
    fun desktop(ticket: String, listener: WebSocketListener): WebSocket {
        require(ticket.matches(Regex("[0-9a-f]{64}")))
        val request = Request.Builder().url(target.origin + "/dashboard/sl-desktop/socket?ticket=$ticket")
            .header("Authorization","Bearer " + credential()).header("Origin",target.origin).build()
        return network.newWebSocket(request,listener)
    }

    /** 离开页面即取消在途请求和连接，不在 UI 线程等待登录。 */
    fun close(desktop: WebSocket?) {
        closed = true
        // 关闭 TLS 连接也可能产生网络写入，不能阻塞界面返回。
        network.dispatcher.executorService.execute {
            desktop?.cancel()
            network.dispatcher.cancelAll()
            network.connectionPool.evictAll()
        }
    }
}
