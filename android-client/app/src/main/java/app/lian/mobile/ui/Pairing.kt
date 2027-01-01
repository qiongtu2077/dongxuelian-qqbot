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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.rememberTextMeasurer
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
    val name = context.applicationInfo.loadLabel(context.packageManager).toString()
    val onScan = {
        scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setPrompt("扫描受信控制台的设备配对码").setOrientationLocked(false).setBeepEnabled(false))
    }
    if (LocalAppearance.current == Appearance.Endfield) {
        StationColumns(.45f, left = {
            StationProductBanner(name)
            StationDisplayEntry(model)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton({ model.navigate(Page.Appearance) }, Modifier.weight(1f), enabled = !model.busy) {
                    Text("外观与主题")
                }
                OutlinedButton({ model.navigate(Page.About) }, Modifier.weight(1f), enabled = !model.busy) {
                    Text("关于")
                }
            }
        }, right = {
            Heading(if (model.secureFileError) "恢复本机连接" else "连接你的机器人服务器")
            PairingActions(model, onScan)
        })
        return
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        TextButton(onClick = { model.navigate(Page.Appearance) }, enabled = !model.busy) {
            Icon(Icons.Outlined.Settings, null, Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text("外观与主题")
        }
        TextButton(onClick = { model.navigate(Page.About) }, enabled = !model.busy) {
            Icon(Icons.Outlined.Info, null, Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text("关于")
        }
    }
    PortraitIdentity("LIANBOARD", name, if (model.secureFileError) "恢复本机连接" else "连接你的机器人服务器",
        welcome = true)
    PairingActions(model, onScan)
}

/** 连接资料不可读时只显示清除操作，不开启相机或新的配对流程。 */
@Composable
private fun PairingActions(model: BoardModel, onScan: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val station = LocalAppearance.current == Appearance.Endfield
    if (model.secureFileError) {
        Button({ model.prompt = Prompt.Clear }, Modifier.fillMaxWidth()) { Text("清除本机连接资料") }
        return
    }
    val button = Modifier.fillMaxWidth().heightIn(min = if (station) 48.dp else 56.dp)
    Button(onClick = onScan, modifier = button, enabled = !model.busy, shape = boardShape(18.dp)) {
        ScanIcon()
        Spacer(Modifier.width(10.dp))
        Text("扫码配对", style = MaterialTheme.typography.titleMedium)
    }
    if (station) {
        FilledTonalButton({ model.navigate(Page.Paste) }, button, enabled = !model.busy, shape = boardShape(18.dp)) {
            Icon(Icons.Outlined.Create, null)
            Spacer(Modifier.width(10.dp))
            Text("粘贴配对信息", style = MaterialTheme.typography.titleMedium)
        }
        TextButton({ model.navigate(Page.Manual) }, Modifier.fillMaxWidth(), enabled = !model.busy) { Text("手动输入配对") }
    } else {
        val scale = LocalDensity.current.fontScale
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            // 两个六字入口在空间不足时整行换位，避免断行后只剩单字。
            val secondary: @Composable (Modifier) -> Unit = { modifier ->
                for ((page, label) in listOf(Page.Paste to "粘贴配对信息", Page.Manual to "手动输入配对")) {
                    FilledTonalButton({ model.navigate(page) }, modifier.heightIn(min = 50.dp), enabled = !model.busy,
                        contentPadding = PaddingValues(horizontal = 9.dp, vertical = 10.dp),
                        shape = RoundedCornerShape(15.dp)) { Text(label, fontWeight = FontWeight.SemiBold) }
                }
            }
            if (maxWidth >= 214.dp * scale) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    secondary(Modifier.weight(1f))
                }
            } else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { secondary(Modifier.fillMaxWidth()) }
        }
    }
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Outlined.Lock, null, tint = colors.primary, modifier = Modifier.size(19.dp))
            Text("如何获取配对码？", fontWeight = FontWeight.SemiBold)
        }
        if (station) Hint("在服务器本机或受信隧道打开网页控制台，前往「安全设置 → 设备与连接 → 添加设备」。配对码十分钟内有效。")
        else {
            Hint("在服务器本机或受信隧道打开网页控制台。")
            Text("安全设置 → 设备与连接 → 添加设备", fontWeight = FontWeight.SemiBold,
                style = MaterialTheme.typography.bodyMedium, color = colors.primary)
            Hint("配对码十分钟内有效，请勿转发。")
        }
    }
}

// --- 编辑与核对 --- //

/** 标记填写和核对两个阶段；修改已有服务器地址时可能直接登录，不误示为首次配对。 */
@Composable
private fun PairingProgress(confirm: Boolean) {
    val scheme = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("填写信息", "核对身份").forEachIndexed { index, label ->
            val active = (index == 1) == confirm
            if (index == 1) HorizontalDivider(Modifier.weight(1f))
            Box(Modifier.size(26.dp).background(if (active) scheme.primary else scheme.surfaceContainerHigh, CircleShape),
                contentAlignment = Alignment.Center) {
                Text((index + 1).toString(), style = MaterialTheme.typography.labelMedium,
                    color = if (active) scheme.onPrimary else scheme.onSurfaceVariant, fontWeight = FontWeight.Bold)
            }
            Text(label, style = MaterialTheme.typography.labelLarge,
                color = if (active) scheme.primary else scheme.onSurfaceVariant,
                fontWeight = if (active) FontWeight.Bold else FontWeight.Normal)
        }
    }
}

/** 配对码和完整材料只留在当前页面内存，不写入系统恢复状态。 */
@Composable
fun PairForm(model: BoardModel) {
    val paste = model.page == Page.Paste
    val manual = model.page == Page.Manual
    var text by remember { mutableStateOf(if (model.page == Page.Address) model.profile?.connection?.target?.origin.orEmpty() else "") }
    var code by remember { mutableStateOf("") }
    val textTooLong = text.length > 4096
    val codeTooLong = manual && code.length > 100
    val field = if (paste) "完整配对信息" else "服务器地址"
    val station = LocalAppearance.current == Appearance.Endfield
    val instruction = when {
        paste -> "长按输入框粘贴网页端复制的完整配对信息。"
        manual -> "填写控制台 HTTPS 地址和一次性码，支持自定义端口。"
        else -> "仅允许切换同一实例的访问地址。证书发生变化时需重新核对指纹。"
    }
    val warning = "请勿发送给陌生人。未确认完整证书指纹前不会提交配对码。"
    val fields: @Composable () -> Unit = {
        // 显示本次输入的真实内容，超限时禁止检查，避免粘贴失败后误提交上一次的地址或配对码。
        OutlinedTextField(value = text, onValueChange = { text = it }, isError = textTooLong,
            label = { Text(field) }, modifier = Modifier.fillMaxWidth(),
            keyboardOptions = KeyboardOptions(keyboardType = if (paste) KeyboardType.Text else KeyboardType.Uri),
            singleLine = !paste, minLines = if (!paste) 1 else if (station) 3 else 5,
            maxLines = if (!paste) 1 else if (station) 5 else 8, enabled = !model.busy)
        if (textTooLong) Text("${field}不能超过 4096 个字符", color = MaterialTheme.colorScheme.error)
        if (manual) OutlinedTextField(value = code, onValueChange = { code = it }, isError = codeTooLong,
            label = { Text("一次性配对码") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            enabled = !model.busy)
        if (codeTooLong) Text("一次性配对码不能超过 100 个字符", color = MaterialTheme.colorScheme.error)
        Button(onClick = { model.prepare(text, if (manual) code else null) },
            enabled = !model.busy && !textTooLong && !codeTooLong && text.isNotBlank() && (!manual || code.isNotBlank()),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) { Text("检查服务器身份") }
    }
    if (station) {
        StationColumns(.38f, left = {
            Panel {
                Heading(if (model.page == Page.Address) "地址变更说明" else "配对说明")
                Text(instruction)
                HorizontalDivider()
                Hint(if (model.page == Page.Address) "核对地址及证书后再重新登录。" else warning)
            }
        }, right = { fields() })
    } else {
        if (model.page != Page.Address) PairingProgress(confirm = false)
        Panel {
            Hint(instruction)
            fields()
        }
        if (model.page != Page.Address) Hint(warning)
    }
}

/** 按实测的等宽字形宽度选择每行组数，宽窄屏都显示全部十六组，并保留可辨认的换行。 */
@Composable
internal fun CertificateFingerprint(pin: String) {
    val style = MaterialTheme.typography.bodyLarge.copy(fontFamily = FontFamily.Monospace)
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val available = constraints.maxWidth
        // 每行只放能完整容纳的 4 位组，按 8、4、2、1 组均分 64 位指纹。
        val digits = listOf(32, 16, 8).firstOrNull { count ->
            measurer.measure(displayPin(pin.take(count)), style, softWrap = false).size.width <= available
        } ?: 4
        Text(pin.chunked(digits).joinToString("\n") { displayPin(it) }, style = style)
    }
}

/** 逐组核对实际连接指纹，初始状态不勾选，拒绝时销毁临时凭据。 */
@Composable
fun ConfirmServer(model: BoardModel) {
    val target = model.candidate ?: return
    val old = model.profile?.connection?.target
    var agreed by remember(target) { mutableStateOf(false) }
    val station = LocalAppearance.current == Appearance.Endfield
    val warning: @Composable () -> Unit = {
        if (old != null) Panel(MaterialTheme.colorScheme.errorContainer) {
            Text("服务器证书已更换", fontWeight = FontWeight.Bold)
            Text("自动登录已暂停。原指纹开头为 " + displayPin(old.pin.take(8)) + "。")
        }
    }
    AdaptiveSections(.49f, left = {
        if (!station) {
            if (old == null) PairingProgress(confirm = true)
            warning()
        }
        Panel {
            Text(target.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(target.origin)
            HorizontalDivider()
            Hint("SHA-256  ·  完整证书指纹")
            Text(displayPin(target.pin.take(8)), color = MaterialTheme.colorScheme.primary,
                style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            CertificateFingerprint(target.pin)
        }
    }, right = {
        // 换证警告与确认动作位于同一栏，避免长地址把警告挤出可见区域。
        if (station) {
            if (old == null) Heading("确认服务器身份") else warning()
        }
        Hint("请与服务器本机或受信页面上的完整指纹逐组核对。异地配对请通过电话等独立途径确认。")
        val check = if (station) Modifier else Modifier.clip(RoundedCornerShape(15.dp))
            .background(if (agreed) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface)
        Row(check.fillMaxWidth().toggleable(agreed, enabled = !model.busy, role = Role.Checkbox,
            onValueChange = { agreed = it }).padding(horizontal = if (station) 0.dp else 13.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Checkbox(agreed, onCheckedChange = null)
            Spacer(Modifier.width(12.dp))
            Text("我已核对完整指纹，确认一致")
        }
        Button(model::confirm, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled = agreed && !model.busy) {
            Text(if (old == null) "确认绑定" else "确认并重新登录")
        }
        TextButton(model::back, Modifier.fillMaxWidth(), enabled = !model.busy) { Text("不一致，返回") }
    })
}
