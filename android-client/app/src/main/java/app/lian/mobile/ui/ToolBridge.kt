package app.lian.mobile.ui

import android.webkit.JavascriptInterface
import app.lian.mobile.auth.ToolSession
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.decodeBase64
import java.io.OutputStream
import java.util.Base64
import java.util.UUID

/** 原生层只接收待提交内容、保存请求和一次性扫码票据，不提供任何凭据读取接口。 */
internal class ToolBridge(
    private val session: ToolSession,
    private val saveFile: (String, (OutputStream) -> Unit) -> Unit,
    private val emit: (String, String, String) -> Unit
) {
    data class Body(val method: String, val path: String, val text: String)
    private val pending = mutableMapOf<String, Body>()
    @Volatile private var desktop: WebSocket? = null
    @Volatile private var current = ""
    @Volatile private var closed = false

    // --- 表单与文件 --- //

    /** 只暂存本次写入，限制中间数据的总大小。 */
    @JavascriptInterface @Synchronized
    fun stage(method: String, path: String, text: String): String {
        if (closed || method !in setOf("POST","PUT","DELETE") || pending.size >= 32 ||
            text.length + pending.values.sumOf { it.text.length } > 32 * 1024 * 1024) return ""
        val id = UUID.randomUUID().toString()
        pending[id] = Body(method, path, text)
        return id
    }

    /** 每份数据只消费一次，禁止把表单投递到另一接口。 */
    @Synchronized
    fun consume(id: String, path: String): Body = checkNotNull(pending.remove(id)).also { require(it.path == path) }

    /** 取消请求时释放还未消费的内容。 */
    @JavascriptInterface @Synchronized
    fun discard(id: String) { pending.remove(id) }

    /** 文件名只用于系统另存对话框，页面无法指定写入路径。 */
    @JavascriptInterface
    fun save(name: String, data: String) {
        if (!closed && data.length <= 16 * 1024 * 1024) {
            saveFile(name.substringAfterLast('/').substringAfterLast('\\').take(128)) { it.write(Base64.getDecoder().decode(data)) }
        }
    }

    /** 工作台下载只能调用固定的文件接口，保存动作仍需系统选择器确认。 */
    @JavascriptInterface
    fun download(name: String, path: String) {
        if (!closed && path.isNotBlank()) {
            saveFile(name.substringAfterLast('/').substringAfterLast('\\').take(128)) { session.download(path,it) }
        }
    }

    // --- 扫码桌面 --- //

    /** 每次新建连接都会隔离上一次桌面的迟到事件。 */
    @JavascriptInterface
    fun connect(ticket: String): String {
        if (closed || !ticket.matches(Regex("[0-9a-f]{64}"))) return ""
        desktop?.cancel()
        val id = UUID.randomUUID().toString()
        current = id
        val listener = object : WebSocketListener() {
            /** 通知 noVNC 可以开始握手。 */
            override fun onOpen(webSocket: WebSocket, response: Response) = emit(id,"open","")
            /** 保留每个二进制帧的边界。 */
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) = emit(id,"message",bytes.base64())
            /** 响应服务端撤销和超时关闭。 */
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000,null) }
            /** 结束已关闭的会话。 */
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = emit(id,"close","")
            /** 不把网络异常中的请求地址或票据交给页面。 */
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = emit(id,"close","")
        }
        try { desktop = session.desktop(ticket,listener) } catch (_: Exception) { emit(id,"close","") }
        if (closed) desktop?.cancel()
        return id
    }

    /** 只向当前会话发送二进制输入。 */
    @JavascriptInterface
    fun send(id: String, encoded: String) {
        if (id == current && encoded.length <= 1_400_000) encoded.decodeBase64()?.let { desktop?.send(it) }
    }

    /** 用户关闭内嵌桌面时结束对应连接。 */
    @JavascriptInterface
    fun disconnect(id: String) {
        if (id == current) desktop?.close(1000,null)
    }

    /** 页面销毁时清空在途内容和短期会话。 */
    @Synchronized
    fun dispose() {
        closed = true
        pending.clear()
        session.close(desktop)
    }
}
