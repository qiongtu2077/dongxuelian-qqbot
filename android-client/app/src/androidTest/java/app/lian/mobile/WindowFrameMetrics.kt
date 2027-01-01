package app.lian.mobile

import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.FrameMetrics
import android.view.Window
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.ceil

/** 按指定动作监听真实 Activity 窗口。横竖屏测试共用同一刷新率预算、采样范围和统计口径。 */
internal fun AndroidComposeTestRule<*, MainActivity>.measureWindowFrames(tag: String, name: String, action: () -> Unit) {
    val window = runOnIdle { activity.window }
    val refresh = runOnIdle { checkNotNull(window.decorView.display).refreshRate }
    val budget = 1_000_000_000.0 / refresh
    val thread = HandlerThread("LianWindowFrames").apply { start() }
    val handler = Handler(thread.looper)
    val durations = ArrayList<Long>()
    var missed = 0
    val listener = Window.OnFrameMetricsAvailableListener { _, frame, dropped ->
        // 系统会复用 FrameMetrics 实例，只留存本次回调中的数值。
        val time = frame.getMetric(FrameMetrics.TOTAL_DURATION)
        if (time > 0) durations.add(time)
        missed += dropped
    }
    runOnIdle { window.addOnFrameMetricsAvailableListener(listener, handler) }
    try {
        action()
        waitForIdle()
    } finally {
        runOnUiThread { window.removeOnFrameMetricsAvailableListener(listener) }
        // 排空异步回调，避免把上一阶段的帧混入下一轮。模拟器性能只记录，不设成败阈值。
        val drained = CountDownLatch(1)
        handler.post { drained.countDown() }
        val complete = drained.await(3, TimeUnit.SECONDS)
        thread.quitSafely()
        thread.join(3000)
        if (!complete || thread.isAlive || durations.isEmpty()) {
            Log.w(tag, "phase=$name no-complete-frame-sample")
        } else {
            durations.sort()
            val count = durations.size
            Log.i(tag, String.format(Locale.ROOT,
                "phase=%s frames=%d refreshHz=%.1f budgetMs=%.2f p50Ms=%.2f p95Ms=%.2f maxMs=%.2f slow=%d over2x=%d over50ms=%d droppedCallbacks=%d",
                name, count, refresh, budget / 1e6, durations[(count - 1) / 2] / 1e6,
                durations[ceil(count * .95).toInt() - 1] / 1e6, durations.last() / 1e6,
                durations.count { it > budget }, durations.count { it > budget * 2 },
                durations.count { it > 50_000_000L }, missed))
        }
    }
}
