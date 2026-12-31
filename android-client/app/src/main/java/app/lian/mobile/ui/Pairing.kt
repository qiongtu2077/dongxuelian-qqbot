package app.lian.mobile.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.lian.mobile.*
import app.lian.mobile.auth.displayPin
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

// --- 启动入口 --- //

/** 扫码入口使用取景框和三个定位点图形。 */
@Composable
private fun ScanIcon() {
    val tint = LocalContentColor.current
    Canvas(Modifier.size(21.dp)) {
        val unit = size.width / 10
        for ((x, y) in listOf(1 to 1, 6 to 1, 1 to 6)) {
            drawRect(tint, Offset(x * unit, y * unit), Size(unit * 3, unit * 3), style = Stroke(unit))
        }
        drawRect(tint, Offset(6 * unit, 6 * unit), Size(unit * 1.6f, unit * 1.6f))
        drawRect(tint, Offset(8 * unit, 8 * unit), Size(unit * 1.6f, unit * 1.6f))
    }
}

/** 仅主动点击扫码才打开本地相机；不自动读取系统剪贴板。 */
@Composable
fun Welcome(model: BoardModel) {
    val scan = rememberLauncherForActivityResult(ScanContract()) { result ->
        result.contents?.let { model.prepare(it) }
    }
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        TextButton(onClick = { model.navigate(Page.Appearance) }, enabled = !model.busy) { Text("外观与主题") }
        TextButton(onClick = { model.navigate(Page.About) }, enabled = !model.busy) { Text("关于") }
    }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(9.dp)) {
        Box(Modifier.size(134.dp).background(colors.primaryContainer, CircleShape), contentAlignment = Alignment.Center) {
            Portrait(92.dp)
        }
        Spacer(Modifier.height(2.dp))
        Text(context.applicationInfo.loadLabel(context.packageManager).toString(),
            style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Text("连接你的机器人服务器", color = colors.onSurfaceVariant)
        Spacer(Modifier.height(18.dp))
    }
    if (model.secureFileError) {
        Button({ model.prompt = Prompt.Clear }, Modifier.fillMaxWidth()) { Text("清除本机连接资料") }
        return
    }
    Button(onClick = { scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
        .setPrompt("扫描受信控制台的设备配对码").setOrientationLocked(false).setBeepEnabled(false)) },
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = !model.busy, shape = RoundedCornerShape(18.dp)) {
        ScanIcon()
        Spacer(Modifier.width(10.dp))
        Text("扫码配对", style = MaterialTheme.typography.titleMedium)
    }
    FilledTonalButton({ model.navigate(Page.Paste) }, Modifier.fillMaxWidth().heightIn(min = 56.dp),
        enabled = !model.busy, shape = RoundedCornerShape(18.dp)) {
        Icon(Icons.Outlined.Create, null)
        Spacer(Modifier.width(10.dp))
        Text("粘贴配对信息", style = MaterialTheme.typography.titleMedium)
    }
    TextButton({ model.navigate(Page.Manual) }, Modifier.fillMaxWidth(), enabled = !model.busy) { Text("手动输入配对") }
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Outlined.Lock, null, tint = colors.primary, modifier = Modifier.size(19.dp))
            Text("如何获取配对码？", fontWeight = FontWeight.SemiBold)
        }
        Hint("在服务器本机或受信隧道打开网页控制台，前往「安全设置 → 设备与连接 → 添加设备」。配对码十分钟内有效。")
    }
}

// --- 编辑与核对 --- //

/** 配对码和完整材料只留在当前页面内存，不写入系统恢复状态。 */
@Composable
fun PairForm(model: BoardModel) {
    val paste = model.page == Page.Paste
    val manual = model.page == Page.Manual
    var text by remember { mutableStateOf(if (model.page == Page.Address) model.profile?.connection?.target?.origin.orEmpty() else "") }
    var code by remember { mutableStateOf("") }
    Hint(when {
        paste -> "长按输入框粘贴网页端复制的完整配对信息。"
        manual -> "填写控制台 HTTPS 地址和一次性码，支持自定义端口。"
        else -> "仅允许切换同一实例的访问地址。证书发生变化时需重新核对指纹。"
    })
    OutlinedTextField(value = text, onValueChange = { if (it.length <= 4096) text = it },
        label = { Text(if (paste) "完整配对信息" else "服务器地址") }, modifier = Modifier.fillMaxWidth(),
        keyboardOptions = KeyboardOptions(keyboardType = if (paste) KeyboardType.Text else KeyboardType.Uri),
        singleLine = !paste, minLines = if (paste) 5 else 1, enabled = !model.busy)
    if (manual) OutlinedTextField(value = code, onValueChange = { if (it.length <= 100) code = it },
        label = { Text("一次性配对码") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
        visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        enabled = !model.busy)
    Button(onClick = { model.prepare(text, if (manual) code else null) },
        enabled = !model.busy && text.isNotBlank() && (!manual || code.isNotBlank()),
        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) { Text("检查服务器身份") }
    Hint("请勿发送给陌生人。未确认完整证书指纹前不会提交配对码。")
}

/** 逐组核对实际连接指纹，初始状态不勾选，拒绝时销毁临时凭据。 */
@Composable
fun ConfirmServer(model: BoardModel) {
    val target = model.candidate ?: return
    val old = model.profile?.connection?.target
    var agreed by remember(target) { mutableStateOf(false) }
    if (old != null) Panel(MaterialTheme.colorScheme.errorContainer) {
        Text("服务器证书已更换", fontWeight = FontWeight.Bold)
        Text("自动登录已暂停。原指纹开头为 " + displayPin(old.pin.take(8)) + "。")
    }
    Panel {
        Text(target.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text(target.origin)
        HorizontalDivider()
        Hint("SHA-256  ·  完整证书指纹")
        Text(displayPin(target.pin.take(8)), color = MaterialTheme.colorScheme.primary,
            style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text(target.pin.chunked(16).joinToString("\n") { displayPin(it) },
            fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyLarge)
    }
    Hint("请与服务器本机或受信页面上的完整指纹逐组核对。异地配对请通过电话等独立途径确认。")
    Row(Modifier.fillMaxWidth().toggleable(agreed, enabled = !model.busy, role = Role.Checkbox,
        onValueChange = { agreed = it }).padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(agreed, onCheckedChange = null)
        Spacer(Modifier.width(12.dp))
        Text("我已核对完整指纹，确认一致")
    }
    Button(model::confirm, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled = agreed && !model.busy) {
        Text(if (old == null) "确认绑定" else "确认并重新登录")
    }
    TextButton(model::back, Modifier.fillMaxWidth(), enabled = !model.busy) { Text("不一致，返回") }
}
