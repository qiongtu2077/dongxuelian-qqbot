package app.lian.mobile

import android.os.SystemClock
import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** 只在主线程调度首页的独立读数。有效期与前台轮询间隔一致，不落盘。 */
internal class HomeReads(
    private val scope: CoroutineScope,
    private val onFailure: (Exception) -> Unit,
    private val now: () -> Long = SystemClock::elapsedRealtime
) {
    enum class Part { Account, Today, Resources, Reminders }

    private val active = mutableStateMapOf<Part, Job>()
    private val pending = mutableSetOf<Job>()
    private val updated = mutableMapOf<Part, Long>()
    private val failures = mutableStateMapOf<Part, Boolean>()
    val loading get() = active.keys.any { it != Part.Reminders }
    val resourceLoading get() = Part.Resources in active
    val failed get() = failures.isNotEmpty()
    val pollingAlerts get() = Part.Reminders in active

    /** 登录核验或其他页面已成功读取同一项时，返回首页可直接复用。 */
    fun received(part: Part) {
        failures.remove(part)
        updated[part] = now()
    }

    /** 不重复提交正在进行的请求。独立发布成功值，不在刷新前清空上次采样。 */
    fun <T> load(part: Part, force: Boolean, read: () -> T, publish: (T) -> Unit) {
        if (part in active) return
        val last = updated[part]
        if (!force && last != null && now() - last < 30_000L) return
        val request = scope.launch(start = CoroutineStart.LAZY) {
            val job = coroutineContext.job
            pending.add(job)
            try {
                val value = withContext(Dispatchers.IO) { read() }
                ensureActive()
                publish(value)
                received(part)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                // 阻塞式 HTTPS 可能在切页后才失败，过期错误也不能改变新页面。
                ensureActive()
                if (part != Part.Reminders) failures[part] = true
                onFailure(error)
            } finally {
                pending.remove(job)
                if (active[part] === job) active.remove(part)
            }
        }
        active[part] = request
        request.start()
    }

    /** 提醒可能已在签收，切页仍保持单次执行。断网或换绑必须同时丢弃其他旧结果。 */
    fun cancel(clear: Boolean = false) {
        if (clear) {
            updated.clear()
            failures.clear()
            active[Part.Reminders]?.cancel()
        }
        for (part in Part.entries) {
            if (part != Part.Reminders) active.remove(part)?.cancel()
        }
    }

    /** 只在更换或清除身份前等旧请求退出，避免旧会话迟到的续期使新登录失效。 */
    suspend fun awaitIdle() {
        pending.toList().joinAll()
    }
}
