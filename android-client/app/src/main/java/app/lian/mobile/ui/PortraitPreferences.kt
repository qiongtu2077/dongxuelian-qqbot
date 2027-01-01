package app.lian.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.graphics.PathParser
import app.lian.mobile.BoardModel
import app.lian.mobile.BuildConfig
import app.lian.mobile.Page
import app.lian.mobile.Tool
import app.lian.mobile.data.label
import org.json.JSONObject

// --- 竖屏设置与工具 --- //

/** 工具沿用项目内的识别图标，避免换主题后同一功能出现不同图意。 */
@Composable
private fun ToolSymbol(mark: Mark, enabled: Boolean) {
    val glyph = remember(mark) {
        PathParser.createPathFromPathData(mark.outline).apply {
            fillType = android.graphics.Path.FillType.EVEN_ODD
        }.asComposePath()
    }
    val colors = MaterialTheme.colorScheme
    val tint = if (enabled) colors.primary else colors.onSurface.copy(alpha = .38f)
    Canvas(Modifier.size(22.dp)) {
        scale(size.width / 32f, pivot = Offset.Zero) { drawPath(glyph, tint) }
    }
}

/** 本机偏好和连接管理分组，远程工具在宽屏排四列、窄屏排两列，离线仍可查看本机设置。 */
@Composable
internal fun PortraitPreferences(model: BoardModel, allowed: Boolean) {
    Heading("应用设置")
    PortraitGroup {
        PortraitRow(Icons.Outlined.Settings, "外观与主题", model.appearance.text) { model.navigate(Page.Appearance) }
        PortraitRow(Icons.Outlined.Notifications, "异常通知", alertSummary(model.alertsEnabled, allowed)) {
            model.navigate(Page.AlertsPage)
        }
        PortraitRow(Icons.Outlined.Info, Page.About.label, "当前版本 " + BuildConfig.VERSION_NAME) { model.navigate(Page.About) }
    }
    Heading("连接与安全")
    PortraitGroup {
        PortraitRow(Icons.Outlined.Lock, "服务器连接", "修改地址与解除绑定") { model.navigate(Page.Server) }
        PortraitRow(Icons.Outlined.Person, "授权设备", "管理已配对设备和查看记录") { model.navigate(Page.Devices) }
    }
    Heading("控制台工具")
    if (!model.online) Hint("连接服务器后可使用控制台工具。")
    val enabled = model.online && !model.busy
    val tools = listOf(
        Tool.Models to Mark.Chip, Tool.Persona to Mark.Persona, Tool.Features to Mark.Guide, Tool.Gallery to Mark.Gallery,
        Tool.Workspace to Mark.Work, Tool.Lists to Mark.List, Tool.Deploy to Mark.Server, Tool.Security to Mark.Shield
    )
    val scale = LocalDensity.current.fontScale
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val count = if (maxWidth >= 465.dp * scale) 4 else 2
        val stacked = maxWidth / count < 140.dp * scale
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            tools.chunked(count).forEach { row ->
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { (item, mark) ->
                        Surface(onClick = { model.openTool(item) }, enabled = enabled,
                            shape = RoundedCornerShape(15.dp), color = MaterialTheme.colorScheme.surface,
                            modifier = Modifier.weight(1f).fillMaxHeight()) {
                            val label: @Composable () -> Unit = {
                                Text(item.label, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge,
                                    textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurface.copy(alpha = if (enabled) 1f else .55f))
                            }
                            if (stacked) Column(Modifier.padding(horizontal = 5.dp, vertical = 10.dp),
                                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                ToolSymbol(mark, enabled)
                                label()
                            } else Row(Modifier.heightIn(min = 58.dp).padding(horizontal = 10.dp),
                                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp, Alignment.CenterHorizontally)) {
                                ToolSymbol(mark, enabled)
                                label()
                            }
                        }
                    }
                }
            }
        }
    }
}

// --- 设备与授权状态 --- //

/** 将本机、有效设备、已撤销设备依次展示，版本、编号与撤销目标仍来自同一行。 */
@Composable
internal fun PortraitDevices(model: BoardModel, devices: List<JSONObject>, limit: Int, audits: List<JSONObject>) {
    val active = devices.count { it.isNull("revokedAt") }
    val sorted = devices.sortedWith(compareByDescending<JSONObject> { it.getBoolean("current") }
        .thenBy { !it.isNull("revokedAt") }.thenByDescending { it.getLong("lastSeen") })
    Panel {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Heading("有效设备") }
            Text("$active / $limit", style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.primary,
                fontWeight = FontWeight.ExtraBold)
        }
        LinearProgressIndicator({ (active.toFloat() / limit).coerceIn(0f, 1f) }, Modifier.fillMaxWidth())
        if (devices.isEmpty()) Hint("暂无已配对设备")
    }
    sorted.forEach { row ->
        val current = row.getBoolean("current")
        val revoked = !row.isNull("revokedAt")
        val name = row.getString("name")
        val id = row.getString("id")
        Panel {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(when { revoked -> "已撤销"; current -> "本机"; else -> "已授权" },
                    Modifier.background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(10.dp))
                        .padding(horizontal = 9.dp, vertical = 5.dp),
                    color = if (revoked) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.labelMedium)
            }
            Hint(id.take(10) + " · " + row.label("version"))
            Fact("最近使用", localTime(row.getLong("lastSeen")))
            if (!revoked && !current) OutlinedButton({ model.revoke(id, name) }, enabled = model.online && !model.busy,
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
                Text("撤销此设备")
            }
        }
    }
    var expanded by remember { mutableStateOf(false) }
    Panel {
        Heading("最近审计")
        if (audits.isEmpty()) Hint("暂无设备操作记录")
        audits.take(if (expanded) audits.size else 3).forEachIndexed { index, audit ->
            if (index > 0) HorizontalDivider()
            AuditRecord(audit)
        }
        if (audits.size > 3) TextButton({ expanded = !expanded }, Modifier.fillMaxWidth()) {
            Text(if (expanded) "收起审计记录" else "查看全部 ${audits.size} 条记录")
        }
    }
}
