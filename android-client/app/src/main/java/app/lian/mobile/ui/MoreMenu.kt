package app.lian.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.lian.mobile.*
import app.lian.mobile.data.*
import org.json.JSONObject
import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect
import app.lian.mobile.alerts.Alerts

/** 全部页面共用的分组标题。 */
@Composable
fun Heading(title:String) {
    if (LocalAppearance.current == Appearance.Endfield) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.width(3.dp).height(15.dp).background(amber))
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        }
        return
    }
    Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
}

/** 仅在用户主动点击后复制单条脱敏资料或公开链接。 */
fun copyText(context: Context, text: String, confirmation: String = "已复制脱敏信息") {
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("莲莲控制台",text))
    Toast.makeText(context, confirmation, Toast.LENGTH_SHORT).show()
}

// --- 应用设置与控制台工具 --- //

/** 订阅偏好与系统许可分别判断，不能把被系统阻止的提醒标作已开启。 */
internal fun alertSummary(subscribed: Boolean, allowed: Boolean): String = when {
    !subscribed -> "已关闭"
    !allowed -> "已订阅，系统通知已关闭"
    else -> "已开启"
}

/** 从系统设置返回时重新查询应用权限和通知渠道，保留原有订阅偏好。 */
@Composable
private fun rememberAlertPermission(): MutableState<Boolean> {
    val context = LocalContext.current
    val allowed = remember(context) { mutableStateOf(Alerts.allowed(context)) }
    LifecycleResumeEffect(context) {
        allowed.value = Alerts.allowed(context)
        onPauseOrDispose {}
    }
    return allowed
}

/** 优先展示手机设置，机器人操作统一放在控制页。 */
@Composable
fun MoreMenu(model:BoardModel) {
    val station = LocalAppearance.current == Appearance.Endfield
    val allowed by rememberAlertPermission()
    if (!station) {
        PortraitPreferences(model, allowed)
        return
    }
    StationColumns(.5f, left = {
        Heading("应用设置")
        MenuRow(Icons.Outlined.Settings, "外观与主题", model.appearance.text) { model.navigate(Page.Appearance) }
        StationDisplayEntry(model)
        MenuRow(Icons.Outlined.Notifications, "异常通知", alertSummary(model.alertsEnabled, allowed)) {
            model.navigate(Page.AlertsPage)
        }
    }, right = {
        Heading("连接与版本")
        MenuRow(Icons.Outlined.Lock, "服务器连接", "修改地址与解除绑定") { model.navigate(Page.Server) }
        MenuRow(Icons.Outlined.Person, "授权设备", "管理已配对设备和查看记录") { model.navigate(Page.Devices) }
        MenuRow(Icons.Outlined.Info, Page.About.label, "当前版本 " + BuildConfig.VERSION_NAME) {
            model.navigate(Page.About)
        }
    })
}

/** 授权设备列表只显示必要的设备资料，当前设备通过专用解绑流程退出。 */
@Composable
fun Devices(model:BoardModel) {
    val station = LocalAppearance.current == Appearance.Endfield
    val result = model.devices
    if (result == null) {
        if (station && !model.busy) StationScroll {
            Hint(if (model.online) "暂无设备资料，请刷新重试。" else "连接服务器后可查看授权设备。")
        } else if (!station && !model.busy) Panel {
            Hint(if (model.online) "暂未读取到设备资料。" else "连接服务器后可查看授权设备。")
            if (model.online) OutlinedButton(model::refresh) { Text("重新读取设备") }
        }
        return
    }
    val all = result.rows("devices")
    val audits = result.rows("audits").take(12)
    if (!station) {
        PortraitDevices(model, all, result.getInt("maxDevices"), audits)
        return
    }
    AdaptiveSections(.49f, left = {
        Heading("有效设备 " + all.count { it.isNull("revokedAt") } + " / " + result.getInt("maxDevices"))
        all.forEach { row ->
            Panel {
                val current = row.getBoolean("current")
                val name = row.getString("name")
                val id = row.getString("id")
                Heading(name + if (current) " · 本机" else "")
                Hint(id.take(10) + " · " + row.label("version"))
                Fact("最近使用", localTime(row.getLong("lastSeen")))
                if (!row.isNull("revokedAt")) Hint("已撤销")
                else if (!current) OutlinedButton({ model.revoke(id, name) }, enabled = model.online && !model.busy) {
                    Text("撤销此设备")
                }
            }
        }
    }, right = {
        Heading("最近审计")
        Panel {
            if (audits.isEmpty()) Hint("暂无设备操作记录")
            audits.forEachIndexed { index, row ->
                if (index > 0) HorizontalDivider()
                AuditRecord(row)
            }
        }
    })
}

/** 审计信息只显示事件、结果、时间与设备短编号。 */
@Composable
internal fun AuditRecord(row: JSONObject) {
    Text(row.getString("event") + " · " + if (row.getBoolean("ok")) "成功" else "失败")
    Hint(localTime(row.getLong("at")) + " · " + row.label("actorId", row.label("deviceId", "系统")).take(10))
}

// --- 系统权限与发布说明 --- //

/** 仅在明确打开开关时请求通知权限，拒绝时可前往系统设置。 */
@Composable
fun NotificationSettings(model:BoardModel) {
    val context=LocalContext.current
    var allowed by rememberAlertPermission()
    val permission=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        model.setAlerts(granted)
        allowed = Alerts.allowed(context)
    }
    val openSystem = {
        context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
    }
    val station = LocalAppearance.current == Appearance.Endfield
    AdaptiveSections(.50f, left = {
        Panel {
            if (station) {
                Heading("待处理异常")
                Fact("系统权限", if (allowed) "允许" else "已关闭")
            } else Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Icon(Icons.Outlined.Notifications, null, Modifier.size(28.dp), tint = MaterialTheme.colorScheme.primary)
                Column(Modifier.weight(1f)) {
                    Heading("待处理异常")
                    Text(alertSummary(model.alertsEnabled, allowed), style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (!allowed && model.alertsEnabled) Hint("订阅已保留。请在系统设置中打开应用通知和「待处理异常」渠道。")
            Hint("仅提醒仍需处理且未被知悉的异常。锁屏隐藏内容，仅显示类别与次数。")
            Button({
                if (model.alertsEnabled) model.setAlerts(false)
                else if (Build.VERSION.SDK_INT >= 33 &&
                    context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                } else if (!allowed) openSystem()
                else model.setAlerts(true)
            }, modifier = Modifier.fillMaxWidth(),
                enabled = !model.busy && (model.online || model.alertsEnabled)) {
                Text(if (model.alertsEnabled) "关闭异常通知" else "开启异常通知")
            }
            if (station) TextButton(openSystem) {
                Text("系统通知设置")
            }
        }
        if (!station) PortraitGroup {
            PortraitRow(Icons.Outlined.Settings, "系统通知设置", if (allowed) "系统权限已允许" else "系统权限已关闭", openSystem)
        }
    }, right = {
        Panel {
            Heading("检查与提醒频率")
            Fact("前台检查", "每 30 秒")
            Fact("后台检查", "联网时约 15 分钟起")
            Fact("频率上限", "每小时 3 条")
            Hint("超额提醒延后合并，发送前重新检查。省电策略可能延迟或跳过后台检查。")
        }
    })
}

/** 当前仓库尚未声明发行许可，保留第三方许可查阅入口。 */
@Composable
fun Licenses() {
    val links: @Composable () -> Unit = {
        ReleaseLink("Kotlin · Apache 2.0","https://github.com/JetBrains/kotlin/blob/master/license/LICENSE.txt")
        ReleaseLink("AndroidX、Compose、WorkManager · Apache 2.0","https://github.com/androidx/androidx/blob/androidx-main/LICENSE.txt")
        ReleaseLink("ZXing · Apache 2.0","https://github.com/zxing/zxing/blob/master/LICENSE")
        ReleaseLink("ZXing Android Embedded · Apache 2.0","https://github.com/journeyapps/zxing-android-embedded/blob/master/COPYING")
        ReleaseLink("OkHttp · Apache 2.0","https://github.com/square/okhttp/blob/master/LICENSE.txt")
        ReleaseLink("Okio · Apache 2.0","https://github.com/square/okio/blob/master/LICENSE.txt")
    }
    AdaptiveSections(.36f, left = {
        Panel {
            Heading("项目许可")
            Text("当前项目尚未声明许可证，请向维护者确认使用范围。")
        }
    }, right = {
        Heading("第三方组件")
        if (LocalAppearance.current == Appearance.Endfield) links() else PortraitGroup { links() }
    })
}
