package app.lian.mobile.alerts

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.work.*
import app.lian.mobile.MainActivity
import app.lian.mobile.R
import app.lian.mobile.auth.*
import app.lian.mobile.data.ConnectionStore
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

private const val CHANNEL = "lian-incidents"
private const val TASK = "lian-incidents-poll"
const val ALERT_ID = "incident"
const val ALERT_SCOPE = "scope"
private const val HOUR = 3600000L
private val categories = mapOf("service" to "服务", "protocol" to "协议", "model" to "模型",
    "config" to "配置", "message" to "消息", "resource" to "资源", "media" to "媒体")

// --- 每设备限频与去重 --- //

data class Alert(val id: String, val category: String, val count: Int)
data class Delivery(val notifications: List<List<Alert>>, val retry: List<String>)

/** 只消费服务端刚刚复核为待处理且未知悉的记录。超额项不签收，下一窗口重新查询。 */
fun planAlerts(items: List<Alert>, delivered: Set<String>, times: List<Long>, now: Long, delayed: Boolean): Delivery {
    val slots = (3 - times.count { it > now - HOUR }).coerceAtLeast(0)
    val unique = items.distinctBy { it.id }
    val fresh = unique.filterNot { it.id in delivered }
    val batches = when {
        slots == 0 || fresh.isEmpty() -> emptyList()
        delayed -> listOf(fresh)
        else -> fresh.take(slots).map { listOf(it) }
    }
    return Delivery(batches, unique.filter { it.id in delivered }.map { it.id })
}

/** 以实例和设备共同限定提醒，换服不能接收上一台的点击或回执。 */
fun Connection.scope(): String = digest((target.instance + "/" + deviceId).toByteArray())

/** 定期任务和前台共用发送记录，持久化的只有匿名编号与时间。 */
object Alerts {
    @Volatile var foreground = false
    private val lock = Any()

    /** 使用应用私有目录，独立于连接资料的跨版本格式。 */
    private fun prefs(context: Context) = context.getSharedPreferences(TASK, Context.MODE_PRIVATE)

    /** 只有同一绑定主动开启后才运行。 */
    fun enabled(context: Context, connection: Connection) = prefs(context).getString("scope", null) == connection.scope()

    /** 系统开关和通知渠道任一禁用都不消费提醒。 */
    fun allowed(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        return manager.areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    /** 只有联网时由系统调度，切换开关不创建重复任务。 */
    fun enable(context: Context, connection: Connection) {
        val channel = NotificationChannel(CHANNEL, "待处理异常", NotificationManager.IMPORTANCE_DEFAULT)
        channel.lockscreenVisibility = Notification.VISIBILITY_SECRET
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        if (!allowed(context)) return
        synchronized(lock) {
            val data = prefs(context)
            val scope = connection.scope()
            if (data.getString("owner",null) != scope) {
                context.getSystemService(NotificationManager::class.java).cancelAll()
                data.edit().clear().putString("owner",scope).apply()
            }
            data.edit().putString("scope",scope).apply()
            val job = PeriodicWorkRequestBuilder<AlertWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setInitialDelay(15, TimeUnit.MINUTES).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(TASK, ExistingPeriodicWorkPolicy.KEEP, job)
        }
    }

    /** 手动暂停保留当前绑定的限频记录，撤销或解绑清除所有本地提醒。 */
    fun stop(context: Context, remove: Boolean, expected: String? = null) = synchronized(lock) {
        val data = prefs(context)
        if (expected != null && data.getString("scope", null) != expected) return@synchronized
        if (remove) data.edit().clear().apply() else data.edit().remove("scope").apply()
        WorkManager.getInstance(context).cancelUniqueWork(TASK)
        context.getSystemService(NotificationManager::class.java).cancelAll()
    }

    /** 已知悉的异常不继续显示。 */
    fun cancel(context: Context, id: String) {
        context.getSystemService(NotificationManager::class.java).cancel(id, 1)
    }

    /** 通知标题只来自固定表，锁屏隐藏。点击后回到应用重新登录，不附带任何凭据。 */
    private fun post(context: Context, scope: String, batch: List<Alert>) {
        val first = batch.first()
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            action = "app.lian.mobile.alert." + first.id
            putExtra(ALERT_ID, first.id)
            putExtra(ALERT_SCOPE, scope)
        }
        val click = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val label = if (batch.size == 1) categories.getValue(first.category) + "异常" else "多项异常"
        val note = Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_alert)
            .setContentTitle(label).setContentText("仍需处理 · 共 " + batch.sumOf { it.count.toLong() } + " 次")
            .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(true).setContentIntent(click).build()
        context.getSystemService(NotificationManager::class.java).notify(first.id, 1, note)
    }

    /** 读完网络结果再次核验绑定。先留本机去重证据再签收，回包丢失只重试签收。 */
    fun poll(context: Context, connection: Connection, service: DeviceClient) {
        if (!enabled(context, connection) || !allowed(context)) return
        val result = service.call("message-trace/reminders")
        if (result.getBoolean("incomplete")) return
        val rows = result.getJSONArray("items")
        val items = List(rows.length()) { index ->
            val row = rows.getJSONObject(index)
            Alert(row.getString("id"), row.getString("category"), row.getInt("count"))
        }.filter { it.id.matches(Regex("[a-f0-9]{24}")) && it.category in categories && it.count > 0 }
        val confirm = mutableListOf<String>()
        synchronized(lock) {
            if (!enabled(context, connection) || !allowed(context)) return
            val data = prefs(context)
            val now = System.currentTimeMillis()
            val times = data.getString("times","").orEmpty().split(',').mapNotNull { it.toLongOrNull() }
                .filter { it > now - HOUR }.toMutableList()
            val sent = data.getStringSet("sent",emptySet()).orEmpty().toMutableSet()
            // 仅保留尚未签收的回执，服务端已经排除已签收、已恢复和已知悉的项。
            sent.retainAll(items.map { it.id }.toSet())
            // 只有服务端已复核的签收列表才能用于撤回其他设备已知悉或已恢复的提醒。
            result.optJSONArray("active")?.let { active ->
                val pending = items.mapTo(mutableSetOf()) { it.id }
                repeat(active.length()) { pending.add(active.getString(it)) }
                val manager = context.getSystemService(NotificationManager::class.java)
                manager.activeNotifications.filter { it.id == 1 && it.tag !in pending }
                    .forEach { manager.cancel(it.tag, it.id) }
            }
            val plan = planAlerts(items, sent, times, now, data.getBoolean("delayed", false))
            confirm.addAll(plan.retry)
            for (batch in plan.notifications) {
                post(context, connection.scope(), batch)
                times.add(now)
                batch.forEach { sent.add(it.id); confirm.add(it.id) }
            }
            check(data.edit().putStringSet("sent", sent).putString("times",times.joinToString(","))
                .putBoolean("delayed",items.any { it.id !in sent }).commit())
        }
        if (confirm.isNotEmpty() && enabled(context,connection))
            service.call("message-trace/reminders/confirm",JSONObject().put("ids",JSONArray(confirm)))
    }
}

// --- 后台执行 --- //

/** 后台不读管理员接口，证书、身份或授权变化时停止。只使用当前密钥，不改写连接文件。 */
class AlertWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    /** 网络失败等下一轮检查，无循环重试或自动重配。 */
    override fun doWork(): Result {
        if (Alerts.foreground) return Result.success()
        val context = applicationContext
        val store = ConnectionStore(context)
        val connection = try { store.read()?.connection } catch (_: Exception) { return Result.success() }
        if (connection == null || connection.pending || !Alerts.enabled(context, connection)) return Result.success()
        if (!Alerts.allowed(context)) {
            Alerts.stop(context, false, connection.scope())
            return Result.success()
        }
        try {
            val target = connection.target
            val transport = Transport(target.origin, probeCertificate(target.origin), target.pin)
            if (Alerts.foreground || !Alerts.enabled(context, connection)) return Result.success()
            val client = DeviceClient(target, store.signer(connection), transport)
            Alerts.poll(context, connection, client)
        } catch (error: ServiceFailure) {
            if (error.code == "DEVICE_REVOKED") Alerts.stop(context, true, connection.scope())
        } catch (_: CertificateChanged) {
            Alerts.stop(context, false, connection.scope())
        } catch (_: Exception) { /* 本轮不可确认，不发送提醒 */ }
        return Result.success()
    }
}
