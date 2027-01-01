package app.lian.mobile.ui

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import java.io.OutputStream
import android.webkit.*
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import app.lian.mobile.BoardModel
import app.lian.mobile.Appearance
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** 工具独占正文区，自行滚动。重新打开只读取页面，不重放上次的提交。 */
@Composable
fun ToolScreen(model: BoardModel, modifier: Modifier) {
    var retry by remember { mutableIntStateOf(0) }
    var error by remember { mutableStateOf("") }
    Box(modifier) {
        if (error.isEmpty()) key(retry) {
            ToolWindow(model) { error = it }
        } else Column(Modifier.align(Alignment.Center).verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment=Alignment.CenterHorizontally) {
            Text(error)
            Spacer(Modifier.height(14.dp))
            Button({ retry++; error = "" }) { Text("重新打开") }
        }
    }
}

/** 以 Android 系统选择器导入图片、音频与文件，导出时由用户确认保存位置。 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun ToolWindow(model: BoardModel, failed: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var callback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    var download by remember { mutableStateOf<((OutputStream) -> Unit)?>(null) }
    var progress by remember { mutableIntStateOf(0) }
    var browser by remember { mutableStateOf<WebView?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val selected = if (result.resultCode == Activity.RESULT_OK && data != null) {
            val clip = data.clipData
            val uris = if (clip == null) listOfNotNull(data.data) else (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
            uris.filter { it.scheme == "content" }.toTypedArray()
        } else null
        callback?.onReceiveValue(selected)
        callback = null
    }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val content = download
        download = null
        if (content != null && uri != null) scope.launch {
            val saved = withContext(Dispatchers.IO) {
                runCatching {
                    checkNotNull(context.contentResolver.openOutputStream(uri)).use { content(it) }
                }.isSuccess
            }
            Toast.makeText(context,if (saved) "文件已保存" else "保存失败，请重试",Toast.LENGTH_SHORT).show()
        }
    }

    // --- 视图生命周期与权限 --- //

    val session = remember { model.toolSession() }
    val webTheme = when (model.appearance) {
        Appearance.Lian -> "lianlian"
        Appearance.Endfield -> "graphite-blue"
        else -> if (MaterialTheme.colorScheme.background.luminance() < 0.5f) "clear-water" else "light"
    }
    val stationSizing = model.stationDisplay.takeIf { model.appearance == Appearance.Endfield }
    val windowBackground = if (stationSizing != null) 0xFF121517.toInt() else MaterialTheme.colorScheme.background.toArgb()
    val bridge = remember {
        ToolBridge(session, { name, data ->
            scope.launch(Dispatchers.Main) {
                if (download == null) {
                    download = data
                    save.launch(name.ifBlank { "download" })
                } else Toast.makeText(context,"正在保存其他文件",Toast.LENGTH_SHORT).show()
            }
        }, { id, type, bytes ->
            // 三个值均为原生生成的 UUID、固定事件名和标准 Base64，不含网页输入。
            scope.launch(Dispatchers.Main) { browser?.evaluateJavascript("window.dispatchEvent(new CustomEvent('lian-desktop',{detail:['$id','$type','$bytes']}))",null) }
        })
    }
    // history.pushState 和扫码窗口的返回栈变化不一定伴随加载进度，按下返回时直接读取当前栈。
    BackHandler {
        val view = browser
        if (view != null && view.canGoBack()) view.goBack() else model.back()
    }
    AndroidView(modifier = Modifier.fillMaxSize(), factory = { activity ->
        WebView(activity).apply {
            browser = this
            setBackgroundColor(windowBackground)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                cacheMode = WebSettings.LOAD_NO_CACHE
                javaScriptCanOpenWindowsAutomatically = false
                // WebView 不继承 Compose 的字体缩放，网页已有的像素字号由内核统一调整。
                if (stationSizing != null) textZoom = (textZoom * stationSizing.fontPercent + 50) / 100
            }
            CookieManager.getInstance().setAcceptThirdPartyCookies(this,false)
            isSaveEnabled = false
            addJavascriptInterface(bridge,"LianPanel")
            // 在网页模块启动前同步本机偏好，不写入扫码桌面或 QQ 登录页。
            val themeScript = "if (location.pathname === '/dashboard/' || location.pathname === '/agent/') " +
                "localStorage.setItem('dashboard_theme', '$webTheme');\n"
            val script = themeScript + activity.assets.open("tool-panel.js").bufferedReader().use { it.readText() }
            // 各方向使用独立样式。竖屏保留系统字体缩放，避免继承横屏分栏比例。
            val toolStyle = stationSizing?.let {
                val variables = ":root{--station-ui:${it.uiPercent / 100f};--station-split:${it.splitOffset}%;}"
                variables + activity.assets.open("station-tools.css").bufferedReader().use { sheet -> sheet.readText() }
            } ?: activity.assets.open("portrait-tools.css").bufferedReader().use { it.readText() }
            webViewClient = ToolBrowser(session,bridge,script,toolStyle) { problem -> scope.launch(Dispatchers.Main) { failed(problem) } }
            webChromeClient = object : WebChromeClient() {
                /** 加载期间在顶栏下方显示进度。 */
                override fun onProgressChanged(view: WebView, newProgress: Int) {
                    progress = newProgress
                }
                /** 仅用系统文档选择器处理页面主动发起的上传。 */
                override fun onShowFileChooser(view: WebView, result: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    callback?.onReceiveValue(null)
                    callback = result
                    val types = params.acceptTypes.filter { '/' in it }
                    pick.launch(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = types.singleOrNull() ?: "*/*"
                        if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES,types.toTypedArray())
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                    })
                    return true
                }
            }
            loadUrl("https://" + session.host + model.tool.entry)
        }
    }, onRelease = { view ->
        callback?.onReceiveValue(null)
        callback = null
        browser = null
        view.stopLoading()
        view.removeJavascriptInterface("LianPanel")
        bridge.dispose()
        view.destroy()
    })
    if (progress < 100) LinearProgressIndicator(Modifier.fillMaxWidth())
}
