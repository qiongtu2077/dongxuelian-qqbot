package app.lian.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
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
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalContext
import app.lian.mobile.alerts.Alerts

/** 全部页面共用的分组标题。 */
@Composable
fun Heading(title:String) {
    Text(title,style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold)
}

/** 仅在用户主动点击后复制单条脱敏资料。 */
fun copyText(context:Context, text:String) {
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("莲莲控制台",text))
    Toast.makeText(context,"已复制脱敏信息",Toast.LENGTH_SHORT).show()
}

/** 网页只获得固定栏目键。浏览器自行鉴权，不传入设备会话或管理员密码。 */
fun openWeb(context:Context,model:BoardModel,tab:String) {
    if (!model.online) return
    val origin=model.profile?.connection?.target?.origin ?: return
    val url=Uri.parse("$origin/dashboard/#section=$tab")
    try { context.startActivity(Intent(Intent.ACTION_VIEW,url)) }
    catch (_: android.content.ActivityNotFoundException) { Toast.makeText(context,"请先安装浏览器",Toast.LENGTH_SHORT).show() }
}

// --- 原生入口和独立网页 --- //

/** 低频编辑与扫码由已有受权网页提供。 */
@Composable
private fun WebRow(model:BoardModel,title:String,section:String) {
    val context=LocalContext.current
    MenuRow(Icons.Outlined.Info,title,if(model.online) "授权网页 · 独立登录" else "授权网页 · 离线不可用") {
        openWeb(context,model,section)
    }
}

/** 按实际实现方式分类，每个入口说明权限及去向。 */
@Composable
fun MoreMenu(model:BoardModel) {
    Heading("机器人配置")
    WebRow(model,"模型与接口","ai-model-api")
    WebRow(model,"人格实验室","persona")
    WebRow(model,"功能与指令","features")
    WebRow(model,"黑白名单","whitelist")
    MenuRow(Icons.Outlined.Person,"群聊与私聊","原生 · 管理员") {model.navigate(Page.Groups)}
    Heading("扩展")
    WebRow(model,"工作台","agent")
    WebRow(model,"莲莲图集","gallery")
    WebRow(model,"部署管理","deploy")
    Hint("网页需单独登录。浏览器无法核验证书时请改用受信控制台，不要忽略证书警告。")
    Heading("连接与安全")
    MenuRow(Icons.Outlined.Lock,"服务器连接","原生 · 改址与解绑") {model.navigate(Page.Server)}
    MenuRow(Icons.Outlined.Person,"授权设备","原生 · 管理员") {model.navigate(Page.Devices)}
    WebRow(model,"安全设置","settings")
    Heading("应用设置")
    MenuRow(Icons.Outlined.Settings,"外观与主题","原生 · "+model.appearance.text) {model.navigate(Page.Appearance)}
    MenuRow(Icons.Outlined.Notifications,"异常通知","原生 · "+if(model.alertsEnabled) "已开启" else "已关闭") {model.navigate(Page.AlertsPage)}
    MenuRow(Icons.Outlined.Info,"应用更新","原生 · 检查新版本") {model.navigate(Page.About)}
    MenuRow(Icons.Outlined.Info,"关于莲莲控制台","原生 · "+BuildConfig.VERSION_NAME) {model.navigate(Page.About)}
}

/** 授权设备列表只显示必要的设备资料，当前设备通过专用解绑流程退出。 */
@Composable
fun Devices(model:BoardModel) {
    val result=model.devices ?: return
    val all=result.rows("devices")
    Heading("有效设备 "+all.count{it.isNull("revokedAt")}+" / "+result.getInt("maxDevices"))
    all.forEach { row ->
        Panel {
            val current=row.getBoolean("current")
            val name=row.getString("name")
            val id=row.getString("id")
            Heading(name+if(current) " · 本机" else "")
            Hint(id.take(10)+" · "+row.label("version"))
            Fact("最近使用",localTime(row.getLong("lastSeen")))
            if (!row.isNull("revokedAt")) Hint("已撤销")
            else if (!current) OutlinedButton({model.revoke(id,name)},enabled=model.online && !model.busy){Text("撤销此设备")}
        }
    }
    Heading("最近审计")
    result.rows("audits").take(12).forEach { row ->
        Panel {
            Text(row.getString("event")+" · "+if(row.getBoolean("ok")) "成功" else "失败")
            Hint(localTime(row.getLong("at"))+" · "+row.label("actorId",row.label("deviceId","系统")).take(10))
        }
    }
}

// --- 系统权限与发布说明 --- //

/** 仅在明确打开开关时请求通知权限，拒绝时可前往系统设置。 */
@Composable
fun NotificationSettings(model:BoardModel) {
    val context=LocalContext.current
    val permission=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        model.setAlerts(granted)
    }
    val allowed=Alerts.allowed(context)
    Panel {
        Heading("待处理异常")
        Fact("系统权限",if (allowed) "允许" else "已关闭")
        Hint("仅提醒仍需处理且未被知悉的异常。锁屏隐藏内容，仅显示类别与次数。")
        Button({
            if(model.alertsEnabled) model.setAlerts(false)
            else if(Build.VERSION.SDK_INT>=33 && !allowed) permission.launch(Manifest.permission.POST_NOTIFICATIONS)
            else model.setAlerts(true)
        },enabled=!model.busy && (model.online || model.alertsEnabled)){Text(if(model.alertsEnabled) "关闭异常通知" else "开启异常通知")}
        TextButton({ context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,context.packageName)) }) {
            Text("系统通知设置")
        }
    }
    Panel {
        Fact("前台检查","每 30 秒")
        Fact("后台检查","联网时约 15 分钟起")
        Fact("频率上限","每小时 3 条")
        Hint("超额提醒延后合并，发送前重新检查。省电策略可能延迟或跳过后台检查。")
    }
}

/** 当前仓库尚未声明发行许可，保留第三方许可查阅入口。 */
@Composable
fun Licenses() {
    Panel {
        Heading("项目许可")
        Text("当前项目尚未声明许可证，请向维护者确认使用范围。")
    }
    Heading("第三方组件")
    ReleaseLink("Kotlin · Apache 2.0","https://github.com/JetBrains/kotlin/blob/master/license/LICENSE.txt")
    ReleaseLink("AndroidX、Compose、WorkManager · Apache 2.0","https://github.com/androidx/androidx/blob/androidx-main/LICENSE.txt")
    ReleaseLink("ZXing · Apache 2.0","https://github.com/zxing/zxing/blob/master/LICENSE")
    ReleaseLink("ZXing Android Embedded · Apache 2.0","https://github.com/journeyapps/zxing-android-embedded/blob/master/COPYING")
}
