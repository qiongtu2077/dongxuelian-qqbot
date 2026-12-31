package app.lian.mobile.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.lian.mobile.*
import app.lian.mobile.R
import app.lian.mobile.data.label
import java.util.Locale

internal val amber = Color(0xFFFFDF21)
private val blackGlass = Color(0xD928282B)
private val shade = Shadow(Color.Black, Offset(1f, 2f), 5f)

// --- 全屏坐标与入口 --- //

/** 菜单按短边统一缩放，两翼与中央硬件共用同一套坐标。 */
@Composable
fun StationHome(model: BoardModel, modifier: Modifier) {
    val motion = rememberStationMotion(model.stationMotion)
    val shift = motion.displacement()
    BoxWithConstraints(modifier.background(Color(0xFF121414)).stationHover(motion), contentAlignment = Alignment.Center) {
        val unit = minOf(maxWidth / 704, maxHeight / 360)
        // 小屏先居中圆盘，再允许向四边拖动，避免初始位置截去整列工具。
        val u = maxOf(unit, 0.79.dp)
        val overflow = if (u > unit) {
            val density = LocalDensity.current
            val x = with(density) { ((u * 760 - maxWidth) / 2).roundToPx().coerceAtLeast(0) }
            val y = with(density) { ((u * 360 - maxHeight) / 2).roundToPx().coerceAtLeast(0) }
            // 横竖屏转换可能先按旧窗口测量，尺寸改变后不能继承旧方向的滚动量。
            Modifier.horizontalScroll(remember(x) { ScrollState(x) }).verticalScroll(remember(y) { ScrollState(y) })
        } else Modifier
        Box(overflow.requiredSize(u * 760, u * 360)) {
            // 底图向画板两侧延伸，极宽屏和视差移动时仍保留连续纹理。
            Image(painterResource(R.drawable.station_terrain), null,
                Modifier.requiredSize(u * 1040, u * 372).parallax(shift, -u * 3),
                contentScale = ContentScale.FillBounds)
            Image(painterResource(R.drawable.station_hardware), null,
                Modifier.offset(u * 200, u * 25).size(u * 380, u * 315).parallax(shift, u * 2),
                contentScale = ContentScale.FillBounds)
            Box(Modifier.fillMaxSize().parallax(shift, u * 4)) { StationMetrics(model, u) }
            Box(Modifier.fillMaxSize().parallax(shift, u * 6)) {
                StationWings(model, u)
                StationHeader(model, u)
                AccountPlate(model, u)
            }
            Text("LIANBOARD", Modifier.align(Alignment.BottomCenter).padding(bottom = u * 10).rotate(-2.5f).parallax(shift, u * 2),
                color = Color.White, style = TextStyle(fontSize = with(LocalDensity.current) { (u * 13).toSp() },
                    fontWeight = FontWeight.Black, letterSpacing = with(LocalDensity.current) { (u * 1.1f).toSp() }, shadow = shade))
        }
        if (model.busy) LinearProgressIndicator(Modifier.align(Alignment.TopCenter).fillMaxWidth().height(2.dp), color = amber)
    }
}

/** 主菜单随圆盘向左展开，右侧十个入口沿相反方向排列。 */
@Composable
private fun StationWings(model: BoardModel, u: Dp) {
    OrbitTile(u, 163f, 82f, -0.54f, "终端控制", Mark.Console, main = true) { model.navigate(Page.Control) }
    OrbitTile(u, 140f, 137f, -0.29f, "群聊与私聊", Mark.Groups, main = true) { model.navigate(Page.Groups) }
    OrbitTile(u, 131f, 193f, -0.04f, "日志中心", Mark.Logs, main = true) { model.navigate(Page.Logs) }
    OrbitTile(u, 138f, 249f, 0.26f, "资源中心", Mark.Resource, main = true) { model.navigate(Page.Resources) }

    OrbitTile(u, 586f, 87f, 0.41f, "模型接口", Mark.Chip, enabled = model.online) { model.openTool(Tool.Models) }
    OrbitTile(u, 642f, 84f, 0.46f, "人格实验", Mark.Persona, enabled = model.online) { model.openTool(Tool.Persona) }
    OrbitTile(u, 601f, 135f, 0.24f, "功能指令", Mark.Guide, enabled = model.online) { model.openTool(Tool.Features) }
    OrbitTile(u, 657f, 132f, 0.29f, "莲莲图集", Mark.Gallery, enabled = model.online) { model.openTool(Tool.Gallery) }
    OrbitTile(u, 608f, 183f, 0.05f, "工作台", Mark.Work, enabled = model.online) { model.openTool(Tool.Workspace) }
    OrbitTile(u, 664f, 180f, 0.09f, "黑白名单", Mark.List, enabled = model.online) { model.openTool(Tool.Lists) }
    OrbitTile(u, 603f, 231f, -0.19f, "部署管理", Mark.Server, enabled = model.online) { model.openTool(Tool.Deploy) }
    OrbitTile(u, 659f, 228f, -0.13f, "安全设置", Mark.Shield, enabled = model.online) { model.openTool(Tool.Security) }
    OrbitTile(u, 590f, 279f, -0.34f, "授权设备", Mark.Device, enabled = model.online) { model.navigate(Page.Devices) }
    OrbitTile(u, 646f, 276f, -0.29f, "其他设置", Mark.More) { model.navigate(Page.More) }
}

/** 右上角展示本机版本入口，左上角直达主题、通知和服务器。 */
@Composable
private fun StationHeader(model: BoardModel, u: Dp) {
    Row(Modifier.offset(u * 145, u * 11).rotate(-3f)) {
        for ((icon, target) in listOf(Icons.Filled.Settings to Page.Appearance,
            Icons.Filled.Notifications to Page.AlertsPage, Icons.Filled.Info to Page.Server)) {
            Column(Modifier.size(u * 39, u * 40).clickable { model.navigate(target) },
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Icon(icon, target.label, Modifier.size(u * 23), tint = Color.White)
                Spacer(Modifier.height(u * 3))
                Box(Modifier.size(u * 23, u * 2).background(Color.White.copy(alpha = 0.35f)))
            }
        }
    }
    Box(Modifier.offset(u * 501, u * 13).size(u * 140, u * 40).rotate(-3f)
        .clip(RoundedCornerShape(u * 4)).background(blackGlass).clickable { model.navigate(Page.About) }
        .border(u, amber, RoundedCornerShape(u * 4))) {
        Image(painterResource(R.drawable.lian_cover), null, Modifier.fillMaxSize(),
            contentScale = ContentScale.Crop, alignment = BiasAlignment(0f, -0.63f))
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(listOf(Color(0xFF8A1828), Color(0xB1580C22),Color.Transparent))))
        Column(Modifier.padding(start = u * 7).align(Alignment.CenterStart)) {
            BoardText("版本动态   /   " + BuildConfig.VERSION_NAME.substringBefore('-'), u * 8, amber)
            BoardText("莲莲控制台", u * 12)
        }
    }
    IconButton(if (model.online) model::refresh else model::retry,
        Modifier.offset(u * 647, u * 8).size(u * 42), enabled = !model.busy) {
        Icon(Icons.Filled.Refresh, if (model.online) "刷新" else "重新连接", tint = Color.White, modifier = Modifier.size(u * 22))
    }
}

// --- 资源状态和快捷下钻 --- //

/** 读数与底座等比缩放，文字阴影与地形分离。 */
@Composable
private fun BoardText(value: String, size: Dp, color: Color = Color.White, modifier: Modifier = Modifier) {
    // 全屏盘面的文字与触控区域一起等比缩放，避免继承普通页较大的行高。
    val typeSize = with(LocalDensity.current) { size.toSp() }
    Text(value, modifier, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis,
        style = TextStyle(fontSize = typeSize, lineHeight = typeSize * 1.23f, fontWeight = FontWeight.Bold, shadow = shade))
}

/** 资源数据缺失时显示破折号，零值是有效采样。 */
private fun percentLabel(value: Double?) = value?.let { String.format(Locale.ROOT, "%.1f%%", it) } ?: "—"

/** 资源快捷指示条可进入对应详情。 */
@Composable
private fun Tag(u: Dp, x: Int, y: Int, text: String, click: () -> Unit) {
    Box(Modifier.offset(u*x,u*y).height(u*32).rotate(-3f).clickable(role = Role.Button, onClick = click),
        contentAlignment = Alignment.Center) {
        Row(Modifier.background(blackGlass, RoundedCornerShape(u*11)).padding(horizontal = u*7, vertical = u*3),
            verticalAlignment = Alignment.CenterVertically) {
            BoardText(text, u*10)
            Spacer(Modifier.width(u*6))
            BoardText("⊕", u*12, amber)
        }
    }
}

/** 内存优先；没有内存采样时用可用的 CPU 读数占据主标记。 */
@Composable
private fun StationMetrics(model: BoardModel, u: Dp) {
    val sample = model.homeResources?.takeIf { model.online }
    val readings = sample?.let { gaugeReadings(it) }
    val memory = readings?.get(0)
    val cpu = readings?.get(1)
    val disk = readings?.get(3)
    val showCpu = memory?.percent == null && cpu?.percent != null
    val main = if (showCpu) cpu else memory
    Tag(u, 257, 44, "主机资源") { model.navigate(Page.Resources) }
    Tag(u, 341, 8, "队列  " + (sample?.waiting ?: "—")) { model.navigate(Page.Resources) }
    Tag(u, 418, 6, "接收  " + (model.dashboard?.today?.getJSONObject("today")?.label("received") ?: "—")) {
        model.navigate(Page.Today)
    }
    // 上右、下左留给实时读数，避免遮住内存金手指与盘片。
    Column(Modifier.offset(u*419,u*71).size(u*121,u*79).rotate(-3f).clickable { model.navigate(Page.Resources) },
        verticalArrangement = Arrangement.Center) {
        BoardText(if (showCpu) "处理器占用" else "内存占用", u*12, amber)
        BoardText(percentLabel(main?.percent), u*28)
        BoardText(main?.detail ?: "暂无采样", u*10)
    }
    Column(Modifier.offset(u*252,u*174).size(u*118,u*66).rotate(-3f).clickable { model.navigate(Page.Resources) },
        horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.Center) {
        BoardText("磁盘使用", u*12, amber)
        BoardText(percentLabel(disk?.percent), u*23)
        BoardText(disk?.detail ?: "暂无采样", u*10)
    }
    Tag(u,204,246,if (showCpu) "内存  暂无采样" else "CPU  " + percentLabel(cpu?.percent)) { model.navigate(Page.Resources) }
    if (!model.online || model.notice.isNotBlank()) {
        Tag(u, 304, 141, model.notice.ifBlank { "已离线，点击重新连接" }.take(19)) {
            if (model.online) model.refresh() else model.retry()
        }
    }
    for ((index, destination) in listOf(Page.Today, Page.Usage).withIndex()) {
        val left = index == 0
        Box(Modifier.offset(u * (if (left) 287 else 392), u * 277).size(u * 100,u * 45)
            .rotate(-3f).clickable { model.navigate(destination) }, contentAlignment = Alignment.Center) {
            GoldWing(left)
            BoardText(if (left) "◈  今日概览" else "▥  模型用量", u*12,
                modifier = Modifier.offset(u * (if (left) 5 else -5), -u * 6))
        }
    }
}

/** 底部两枚快捷键共用弧形外缘和分离的点击区域。 */
@Composable
private fun GoldWing(left: Boolean) {
    Canvas(Modifier.fillMaxSize()) {
        val w = size.width
        val h = size.height
        val panel = Path().apply {
            moveTo(0f, 0f)
            lineTo(w, 0f)
            lineTo(w, if (left) h else h * 0.32f)
            quadraticTo(if (left) w * 0.4f else w * 0.6f, h * 0.96f, 0f, if (left) h * 0.32f else h)
            close()
        }
        drawPath(panel, Brush.verticalGradient(listOf(Color(0xD0856916),Color(0xD4C99F16),amber)))
        drawPath(panel, amber, style = androidx.compose.ui.graphics.drawscope.Stroke(1.dp.toPx()))
    }
}

/** 左下角只显示已核实的账号，进度线展示当日有效消息中的确认回复比例。 */
@Composable
private fun AccountPlate(model: BoardModel, u: Dp) {
    val today = model.dashboard?.today?.getJSONObject("today")
    val received = today?.getLong("received") ?: 0
    val replied = today?.getLong("replied") ?: 0
    val account = model.botStatus?.onlineQq?.takeIf { model.online && it.isNotBlank() }
    val shape = RoundedCornerShape(u * 6)
    Row(Modifier.offset(u*101,u*285).size(u*178,u*56).rotate(-3f)
        .background(blackGlass,shape).border(u*0.8f,amber.copy(alpha = 0.7f),shape)
        .clickable { model.navigate(Page.Today) }.padding(u*6), verticalAlignment = Alignment.CenterVertically) {
        Portrait(u*40)
        Spacer(Modifier.width(u*7))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(u*1.5f)) {
            BoardText("账号 · 运行概览",u*9,amber)
            BoardText(account ?: "未核对在线",u*13)
            Box(Modifier.fillMaxWidth().height(u*2).background(Color.Gray)) {
                if (received > 0) Box(Modifier.fillMaxWidth((replied.toFloat()/received).coerceIn(0f,1f)).fillMaxHeight().background(amber))
            }
            BoardText(if (today == null) "今日暂无统计" else "确认回复   $replied / $received",u*8)
        }
    }
    BoardText(if (model.online) "▰  已连接" else "▱  离线",u*9,modifier = Modifier.offset(u*53,u*335))
}
