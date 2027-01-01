package app.lian.mobile.ui

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import app.lian.mobile.auth.ClientFailure
import app.lian.mobile.auth.ServiceFailure
import app.lian.mobile.auth.ToolSession
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayInputStream

/** 工具窗口只渲染受信控制台，所有资源均由原生客户端核对地址、证书和设备身份后获取。 */
internal class ToolBrowser(
    private val session: ToolSession,
    private val bridge: ToolBridge,
    private val script: String,
    private val stationStyle: String?,
    private val failed: (String) -> Unit
) : WebViewClient() {
    private val html = setOf("/dashboard/","/agent/","/dashboard/sl-desktop/","/webui/")
    private val json = "application/json; charset=utf-8".toMediaType()
    private val policy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' data:; " +
        "connect-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'"

    /** 仅允许切换到站内固定入口，NapCat 的资源和存储与控制台隔离。 */
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val uri = request.url
        if (uri.scheme != "https") return true
        if (uri.authority == session.host && uri.path == "/webui/" && request.isForMainFrame) {
            view.loadUrl("https://" + session.napcat + "/webui/")
            return true
        }
        return uri.encodedPath !in html || !session.allowed(uri.authority.orEmpty(),uri.encodedPath.orEmpty())
    }

    /** 拦截失败也返回本地响应，绝不退回 WebView 的默认网络栈。 */
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
        val uri = request.url
        val site = uri.authority.orEmpty()
        val path = uri.encodedPath.orEmpty()
        val empty = WebResourceResponse("text/plain","utf-8",403,"Forbidden",emptyMap(),ByteArrayInputStream(byteArrayOf()))
        if (uri.scheme != "https" || !session.allowed(site,path) || request.method != "GET") return empty
        if (request.isForMainFrame && path !in html) return empty
        return try {
            val key = request.requestHeaders.entries.find { it.key.equals("X-Lian-Body",true) }?.value
            val body = key?.let { bridge.consume(it,path) }
            val result = session.fetch(site,path,uri.encodedQuery,body?.method ?: "GET",
                body?.text?.toRequestBody(json),request.requestHeaders["Range"])
            if (result.code in 300..399 || result.code == 401 || (request.isForMainFrame && !result.isSuccessful)) {
                result.close()
                if (result.code == 401) failed("设备授权已失效，请重新连接服务器")
                else if (request.isForMainFrame) failed("工具暂时不可用，请检查服务器状态")
                return empty
            }
            // 仅转发渲染所需的响应信息，不传递认证 Cookie、位置或原始头部。
            val headers = mutableMapOf("Cache-Control" to "no-store","Referrer-Policy" to "no-referrer",
                "Content-Security-Policy" to policy,"X-Content-Type-Options" to "nosniff")
            result.header("Content-Range")?.let { headers["Content-Range"] = it }
            val mime = result.header("Content-Type")?.substringBefore(';') ?: "application/octet-stream"
            val content = checkNotNull(result.body)
            val input = when {
                mime == "text/html" && path in html -> {
                    val original = result.use { content.string() }
                    // 只重排控制台和工作台。扫码桌面及第三方登录页沿用其自身的视口坐标。
                    val source = if (stationStyle != null && (path == "/dashboard/" || path == "/agent/")) {
                        original.replaceFirst("</head>", "<style>$stationStyle</style></head>", ignoreCase = true)
                    } else original
                    // 在模块脚本和 noVNC 之前注册本地表单桥。页面不会得到设备令牌。
                    val end = source.indexOf('>', source.indexOf("<html",ignoreCase=true))
                    val page = source.take(end+1) + "<script>" + script + "</script>" + source.drop(end+1)
                    page.byteInputStream()
                }
                mime == "text/html" -> { result.close(); return empty }
                else -> content.byteStream()
            }
            WebResourceResponse(mime,"UTF-8",result.code,result.message.ifBlank { "Response" },headers,input)
        } catch (error: Exception) {
            if (request.isForMainFrame || error is ServiceFailure || path.endsWith(".js")) {
                failed(when (error) {
                    is ClientFailure -> error.messageForUser
                    is ServiceFailure -> "设备授权不可用，请返回应用重新连接"
                    else -> "工具加载失败，请检查连接后重试"
                })
            }
            empty
        }
    }
}
