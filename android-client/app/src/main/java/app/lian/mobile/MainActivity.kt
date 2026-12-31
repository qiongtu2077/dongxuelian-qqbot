package app.lian.mobile

import android.net.ConnectivityManager
import android.content.Intent
import android.content.pm.ActivityInfo
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.Lifecycle
import app.lian.mobile.alerts.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import android.net.Network
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.DisposableEffect
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.graphics.luminance
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.WindowInsetsCompat
import app.lian.mobile.ui.Board
import app.lian.mobile.ui.BoardTheme

/** 单 Activity 宿主。只在前台监听默认网络变化，不开启后台轮询。 */
class MainActivity : ComponentActivity() {
    private val model by viewModels<BoardModel>()
    private val connectivity by lazy { getSystemService(ConnectivityManager::class.java) }
    private var currentNetwork: Network? = null
    private var foreground = false
    private val callback = object : ConnectivityManager.NetworkCallback() {
        /** 网络切换后只刷新可读状态，不重放上次操作。 */
        override fun onAvailable(network: Network) = runOnUiThread {
            if (foreground && currentNetwork != network) {
                currentNetwork = network
                model.foreground()
            }
        }
        /** 只对当前网络的断开事件收起远程操作。 */
        override fun onLost(network: Network) = runOnUiThread {
            if (foreground && currentNetwork == network) {
                currentNetwork = null
                model.networkUnavailable()
            }
        }
    }

    /** 含配对信息、管理员口令和日志的页面禁止截屏或任务预览。 */
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) readAlert(intent)
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                // Activity 不可见时取消前台轮询。
                while (true) {
                    delay(30000)
                    model.tick()
                }
            }
        }
        setContent {
            // 方向由已保存的主题决定，旋转后沿用同一个 ViewModel。
            DisposableEffect(model.appearance) {
                val direction = if (model.appearance == Appearance.Endfield)
                    ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                if (requestedOrientation != direction) requestedOrientation = direction
                onDispose {}
            }
            val sensitive = model.page in listOf(Page.Paste, Page.Manual, Page.Verify, Page.Logs, Page.Detail, Page.Incident, Page.Devices, Page.Groups, Page.Usage) ||
                model.page == Page.GroupDetail || model.page == Page.PrivateDetail || model.prompt != null
            DisposableEffect(sensitive) {
                if (sensitive) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                onDispose {}
            }
            BoardTheme(model.appearance) {
                val colors = MaterialTheme.colorScheme
                // 仅圆盘主页沉浸显示，从屏幕边缘滑动仍可调出系统栏。
                val immersive = model.appearance == Appearance.Endfield && model.page == Page.Home
                DisposableEffect(immersive) {
                    val bars = WindowInsetsControllerCompat(window, window.decorView)
                    val previous = bars.systemBarsBehavior
                    if (immersive) {
                        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        bars.hide(WindowInsetsCompat.Type.systemBars())
                    }
                    onDispose {
                        if (immersive) {
                            bars.systemBarsBehavior = previous
                            bars.show(WindowInsetsCompat.Type.systemBars())
                        }
                    }
                }
                DisposableEffect(colors.background) {
                    // 手动指定主题时，系统状态栏和导航栏的图标也跟随应用底色。
                    val bars = WindowInsetsControllerCompat(window, window.decorView)
                    val light = colors.background.luminance() > 0.5f
                    bars.isAppearanceLightStatusBars = light
                    bars.isAppearanceLightNavigationBars = light
                    onDispose {}
                }
                Surface(color = colors.background, contentColor = colors.onBackground) { Board(model) }
            }
        }
    }

    /** 已有前台实例也走同一套通知验证。 */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readAlert(intent)
    }

    /** 显式通知只传递匿名范围与事件编号。 */
    private fun readAlert(intent: Intent) {
        val id = intent.getStringExtra(ALERT_ID) ?: return
        model.notification(intent.getStringExtra(ALERT_SCOPE).orEmpty(), id)
    }

    /** 旋转或回到前台时只保留一个网络订阅。 */
    override fun onStart() {
        super.onStart()
        Alerts.foreground = true
        foreground = true
        connectivity.registerDefaultNetworkCallback(callback)
        // 后台断网时错过了 onLost，重新注册也不会为不存在的默认网络补发事件。
        if (connectivity.activeNetwork == null) model.networkUnavailable()
    }

    /** 后台不再响应网络变化。 */
    override fun onStop() {
        Alerts.foreground = false
        foreground = false
        connectivity.unregisterNetworkCallback(callback)
        currentNetwork = null
        super.onStop()
    }
}
