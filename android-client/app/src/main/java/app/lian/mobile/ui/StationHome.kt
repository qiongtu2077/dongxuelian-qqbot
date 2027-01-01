package app.lian.mobile.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.lian.mobile.*
import app.lian.mobile.R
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
    val sample = model.homeResources?.takeIf { model.online }
    val readings = remember(sample) { sample?.let(::gaugeReadings) }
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
            StationDial(Modifier.requiredSize(u * 1040, u * 372).parallax(shift, -u * 3), homeLens = true)
            StationWires(u, shift)
            StationHardware(u * .92f, readings?.get(0)?.percent, readings?.get(3)?.percent,
                Modifier.offset(u * 269, u * 59).parallax(shift, u * 2))
            Box(Modifier.fillMaxSize().parallax(shift, u * 4)) { StationMetrics(model, u, readings) }
            Box(Modifier.fillMaxSize().parallax(shift, u * 6)) {
                StationWings(model, u)
                StationHeader(model, u)
                AccountPlate(model, u)
            }
            Text("LIANBOARD", Modifier.offset(u * 354, u * 330).rotate(-3f).parallax(shift, u * 2)
                .drawBehind {
                    // 让穿过字标的刻度渐隐，保留圆盘外缘的连贯性。
                    val fade = Brush.horizontalGradient(listOf(Color.Transparent, Color(0xFF101113),
                        Color(0xFF101113), Color.Transparent), -size.width * .25f, size.width * 1.25f)
                    drawRect(fade, Offset(-size.width * .25f, 0f), Size(size.width * 1.5f, size.height))
                },
                color = Color.White, style = TextStyle(fontSize = with(LocalDensity.current) { (u * 12).toSp() },
                    fontWeight = FontWeight.Black, letterSpacing = with(LocalDensity.current) { (u * .7f).toSp() }, shadow = shade))
        }
        if (model.busy) LinearProgressIndicator(Modifier.align(Alignment.TopCenter).fillMaxWidth().height(2.dp), color = amber)
    }
}

/** 主菜单随圆盘向左展开，右侧十个入口沿相反方向排列。 */
@Composable
private fun StationWings(model: BoardModel, u: Dp) {
    OrbitRail(u, main = true) {
        OrbitTile(u, -2, 0, "终端控制", Mark.Console) { model.navigate(Page.Control) }
        OrbitTile(u, -1, 0, "群聊与私聊", Mark.Groups) { model.navigate(Page.Groups) }
        OrbitTile(u, 0, 0, "日志中心", Mark.Logs) { model.navigate(Page.Logs) }
        OrbitTile(u, 1, 0, "资源中心", Mark.Resource) { model.navigate(Page.Resources) }
    }
    OrbitRail(u, main = false) {
        OrbitTile(u, -2, -1, "模型接口", Mark.Chip, model.online) { model.openTool(Tool.Models) }
        OrbitTile(u, -2, 1, "人格实验", Mark.Persona, model.online) { model.openTool(Tool.Persona) }
        OrbitTile(u, -1, -1, "功能指令", Mark.Guide, model.online) { model.openTool(Tool.Features) }
        OrbitTile(u, -1, 1, "莲莲图集", Mark.Gallery, model.online) { model.openTool(Tool.Gallery) }
        OrbitTile(u, 0, -1, "工作台", Mark.Work, model.online) { model.openTool(Tool.Workspace) }
        OrbitTile(u, 0, 1, "黑白名单", Mark.List, model.online) { model.openTool(Tool.Lists) }
        OrbitTile(u, 1, -1, "部署管理", Mark.Server, model.online) { model.openTool(Tool.Deploy) }
        OrbitTile(u, 1, 1, "安全设置", Mark.Shield, model.online) { model.openTool(Tool.Security) }
        OrbitTile(u, 2, -1, "授权设备", Mark.Device, model.online) { model.navigate(Page.Devices) }
        OrbitTile(u, 2, 1, "其他设置", Mark.More) { model.navigate(Page.More) }
    }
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
    // 版本横幅与右侧工具列共用倾角，底边短线把图像同菜单隔开。
    Box(Modifier.offset(u * 506, u * 14).size(u * 137, u * 39).rotate(-3f)
        .drawBehind {
            val k = u.toPx()
            drawLine(amber, Offset(7f, 42f) * k, Offset(49f, 42f) * k, k)
            drawLine(Color.White.copy(.5f), Offset(52f, 42f) * k, Offset(131f, 42f) * k, k * .55f)
        }.clip(CutCornerShape(u * 4)).background(blackGlass).clickable { model.navigate(Page.About) }
        .border(u * .75f, Brush.horizontalGradient(listOf(amber, Color(0x44FFFFFF))), CutCornerShape(u * 4))) {
        Image(painterResource(R.drawable.lian_cover), null, Modifier.fillMaxSize(),
            contentScale = ContentScale.Crop, alignment = BiasAlignment(0f, -0.63f))
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(listOf(Color(0xFF521224), Color(0xBC821329),Color.Transparent))))
        Column(Modifier.padding(start = u * 9).align(Alignment.CenterStart)) {
            BoardText("版本动态   /   " + BuildConfig.VERSION_NAME.substringBefore('-'), u * 7.5f, amber)
            BoardText("莲莲控制台", u * 11)
        }
    }
    IconButton(if (model.online) model::refresh else model::retry,
        Modifier.offset(u * 647, u * 8).size(u * 42), enabled = !model.busy && !model.homeLoading) {
        Icon(Icons.Filled.Refresh, if (model.online) "刷新" else "重新连接", tint = Color.White, modifier = Modifier.size(u * 22))
    }
}

// --- 资源状态和快捷下钻 --- //

/** 读数与底座等比缩放，文字阴影与电路底纹分离。 */
@Composable
private fun BoardText(value: String, size: Dp, color: Color = Color.White, modifier: Modifier = Modifier) {
    // 全屏盘面的文字与触控区域一起等比缩放，避免继承普通页较大的行高。
    val typeSize = with(LocalDensity.current) { size.toSp() }
    Text(value, modifier, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis,
        style = TextStyle(fontSize = typeSize, lineHeight = typeSize * 1.23f, fontWeight = FontWeight.Bold, shadow = shade))
}

/** 资源数据缺失时显示破折号，零值是有效采样。 */
private fun percentLabel(value: Double?) = value?.let { String.format(Locale.ROOT, "%.1f%%", it) } ?: "—"

/** 两个等宽的入口共用水平基线。计数位数改变时，图标、标题和加号保持原位。 */
@Composable
private fun StationCounters(model: BoardModel, u: Dp) {
    val pending = model.homeResources?.takeIf { model.online }?.waiting
    val received = model.homeToday?.getJSONObject("today")?.getLong("received")
    Row(Modifier.offset(u * 276, u * 11).size(u * 220, u * 36),
        verticalAlignment = Alignment.CenterVertically) {
        for (queue in listOf(true, false)) {
            val count = if (queue) pending?.toLong() else received
            // 超过六位时按万显示，详细页保留精确计数。
            val value = when {
                count == null -> "—"
                count >= 1_000_000 -> "${count / 10_000}万"
                else -> count.toString()
            }
            val tone = if (queue) amber else Color(0xFFFACBAD)
            val outline = CutCornerShape(u * 4)
            Box(Modifier.weight(1f).fillMaxHeight().clickable(role = Role.Button) {
                model.navigate(if (queue) Page.Resources else Page.Today)
            }, contentAlignment = Alignment.Center) {
                Row(Modifier.fillMaxWidth().height(u * 23).background(
                    Brush.verticalGradient(listOf(Color(0xEF333538), Color(0xF419191B))), outline)
                    .border(u * .5f, Color(0x559FA2A4), outline).padding(horizontal = u * 5),
                    verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (queue) Icons.AutoMirrored.Filled.List else Icons.Filled.Email, null, Modifier.size(u * 14), tint = tone)
                    Spacer(Modifier.width(u * 3))
                    BoardText(if (queue) "排队任务" else "今日接收", u * 9f, Color(0xFFEBEBE8))
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        BoardText(value, u * when {
                            value.length <= 4 -> 12f
                            value.length == 5 -> 10f
                            else -> 9f
                        })
                    }
                    Icon(Icons.Filled.Add, null, Modifier.size(u * 11).background(Color(0xFFE8E7E4), CircleShape),
                        tint = Color(0xFF17181B))
                }
            }
            if (queue) Spacer(Modifier.width(u * 4))
        }
    }
}

/** 两块读数用同一字号与刻度，数值靠近硬件，单位和容量退到第二层。 */
@Composable
private fun HardwareReading(u: Dp, memory: Boolean, reading: GaugeReading?, missing: String, onClick: () -> Unit) {
    val tint = if (memory) amber else diskTint
    val label = percentLabel(reading?.percent)
    val percentSize = with(LocalDensity.current) { (u * 14).toSp() }
    val large = with(LocalDensity.current) { (u * 26).toSp() }
    Column(Modifier.offset(u * (if (memory) 420 else 248), u * (if (memory) 75 else 164))
        .size(u * 116, u * 70).rotate(-3f).clickable(role = Role.Button, onClick = onClick),
        horizontalAlignment = if (memory) Alignment.Start else Alignment.End, verticalArrangement = Arrangement.Center) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(u * 4)) {
            if (memory) Box(Modifier.size(u * 10, u * 2).background(tint))
            BoardText(if (memory) "内存占用" else "磁盘占用", u * 10, tint)
            if (!memory) Box(Modifier.size(u * 10, u * 2).background(tint))
        }
        Text(buildAnnotatedString {
            append(label.removeSuffix("%"))
            if (label.endsWith('%')) withStyle(SpanStyle(fontSize = percentSize)) { append("%") }
        }, color = Color.White, maxLines = 1,
            style = TextStyle(fontSize = large, lineHeight = large * 1.13f, fontWeight = FontWeight.Black, shadow = shade))
        BoardText(reading?.detail ?: missing, u * 9, Color(0xFFE1E2E2))
    }
}

/** CPU 读数与资源入口共用底座，避开圆盘左缘的排线。 */
@Composable
private fun HostLink(u: Dp, cpu: Double?, onClick: () -> Unit) {
    Row(Modifier.offset(u * 220, u * 239).size(u * 146, u * 36).rotate(-3f)
        .clickable(role = Role.Button, onClick = onClick), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.height(u * 22).background(Brush.horizontalGradient(listOf(Color(0xF41C1D21), Color(0xD6393A3D))),
            RoundedCornerShape(u * 3, u * 12, u * 12, u * 3)).padding(start = u * 5, end = u * 6),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(u * 4)) {
            Box(Modifier.size(u * 1.5f, u * 10).background(amber))
            BoardText("主机资源", u * 9)
            Box(Modifier.size(u * .5f, u * 10).background(Color.White.copy(.35f)))
            BoardText("CPU", u * 8, Color(0xFFCCCCCB))
            BoardText(percentLabel(cpu), u * 12, amber)
        }
    }
}

/** 内存和磁盘读数与水位共用采样，缺失时仍保留各自的名称和入口。 */
@Composable
private fun StationMetrics(model: BoardModel, u: Dp, readings: List<GaugeReading>?) {
    val missing = if (model.resourceLoading) "采样中…" else "暂无采样"
    StationCounters(model, u)
    HardwareReading(u, true, readings?.get(0), missing) { model.navigate(Page.Resources) }
    HardwareReading(u, false, readings?.get(3), missing) { model.navigate(Page.Resources) }
    HostLink(u, readings?.get(1)?.percent) { model.navigate(Page.Resources) }
    if (!model.busy && (!model.online || model.notice.isNotBlank() || model.homeFailed)) {
        val message = model.notice.ifBlank { if (model.online) "部分数据未更新，点击重试" else "已离线，点击重新连接" }
        Box(Modifier.offset(u * 265, u * 136).size(u * 245, u * 38).clickable {
            if (model.online) model.refresh() else model.retry()
        }, contentAlignment = Alignment.Center) {
            BoardText(message.take(19), u * 10, amber, Modifier.background(blackGlass, CutCornerShape(u * 4))
                .padding(horizontal = u * 9, vertical = u * 5))
        }
    }
    // 两边共享同一旋转中心，分缝两侧的上下边始终齐平。
    Row(Modifier.offset(u * 287, u * 277).rotate(-3f), horizontalArrangement = Arrangement.spacedBy(u * 4)) {
        for (destination in listOf(Page.Today, Page.Usage)) {
            val left = destination == Page.Today
            Box(Modifier.size(u * 100,u * 45).clickable(role = Role.Button) { model.navigate(destination) },
                contentAlignment = Alignment.Center) {
                GoldWing(left)
                Row(Modifier.offset(u * (if (left) 7 else -7), -u * 7),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(u * 5)) {
                    if (left) Icon(Icons.Filled.DateRange, null, Modifier.size(u * 15), tint = Color.White)
                    BoardText(if (left) "今日概览" else "模型用量", u*11)
                    if (!left) Icon(Icons.AutoMirrored.Filled.List, null, Modifier.size(u * 15), tint = Color.White)
                }
            }
        }
    }
}

/** 共用一条弧面，金色下沿、暗色内描和短刻线都裁到同一轮廓，右侧只镜像底板。 */
@Composable
private fun GoldWing(left: Boolean) {
    Canvas(Modifier.fillMaxSize().graphicsLayer { scaleX = if (left) 1f else -1f }) {
        val w = size.width
        val h = size.height
        val k = w / 100
        val panel = Path().apply {
            moveTo(0f, 0f)
            lineTo(w * .78f, 0f)
            lineTo(w * .96f, k * 2)
            quadraticTo(w, k * 2, w, k * 5)
            lineTo(w, h - k * 3)
            quadraticTo(w, h, w - k * 3, h)
            quadraticTo(w * .41f, h * .96f, 0f, h * .32f)
            close()
        }
        drawPath(panel, Brush.verticalGradient(listOf(Color(0xD890751C), Color(0xCCB79928), Color(0xDDFFD726))))
        clipPath(panel) {
            // 斜纹只在上半部露出，给白色标题留出明暗对比。
            for (i in 0..35) {
                drawLine(Color(0x0DFFFFD7), Offset(i * 3.5f * k, 0f), Offset((i * 3.5f - 19) * k, h), k)
            }
            drawRect(amber, Offset(0f, h * .64f), Size(w, h * .36f))
            drawPath(panel, Color(0xA94B3E1F), style = Stroke(k * 3))
            drawRect(Color(0xFF433C28), Offset(w * .925f, h * .79f), Size(k * 2.5f, k * 2.5f))
        }
        drawPath(panel, Color(0xE8FFE558), style = Stroke(k * .85f))
    }
}

/** 左下角只显示已核实的账号，进度线展示当日有效消息中的确认回复比例。 */
@Composable
private fun AccountPlate(model: BoardModel, u: Dp) {
    val today = model.homeToday?.getJSONObject("today")
    val received = today?.getLong("received") ?: 0
    val replied = today?.getLong("replied") ?: 0
    val bot = model.botStatus?.takeIf { model.online && it.onlineQq.isNotBlank() }
    val nickname = bot?.onlineNickname?.takeIf { it.isNotBlank() }
    val shape = RoundedCornerShape(u * 5)
    val border = Brush.horizontalGradient(listOf(Color(0x2BBEBEBE), Color(0x66D9D8C2), Color(0xCCF8DE42)))
    Row(Modifier.offset(u*101,u*285).size(u*178,u*56).rotate(-3f)
        .background(Brush.horizontalGradient(listOf(Color(0xF3161719), Color(0xF7383738))), shape)
        .border(u * .7f, border, shape).clip(shape)
        .clickable { model.navigate(Page.Today) }.padding(start = u*7, end = u*10, top = u*3, bottom = u*3),
        verticalAlignment = Alignment.CenterVertically) {
        val frame = CutCornerShape(u * 3)
        Image(painterResource(R.drawable.lianlian), null, Modifier.size(u * 40).clip(frame)
            .border(u * .7f, border, frame), contentScale = ContentScale.Crop)
        Spacer(Modifier.width(u*8))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(u)) {
            BoardText(nickname ?: bot?.onlineQq ?: "未核对在线", u * 12.5f)
            if (nickname != null) BoardText(bot.onlineQq, u * 9, Color(0xFFD2D2D2))
            Box(Modifier.fillMaxWidth().height(u*1.6f).background(Color(0xFF68696B))) {
                if (received > 0) Box(Modifier.fillMaxWidth((replied.toFloat()/received).coerceIn(0f,1f)).fillMaxHeight().background(amber))
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                BoardText(if (today == null) "今日暂无统计" else "确认回复", u * 8)
                if (today != null) BoardText("$replied / $received", u * 8, amber)
            }
        }
    }
    Row(Modifier.offset(u * 49, u * 334), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(u * 3)) {
        Row(Modifier.height(u * 8), verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(u * .8f)) {
            for (i in 1..3) Box(Modifier.size(u * 1.7f, u * (i * 2.4f))
                .background(if (model.online) Color.White else Color.Gray))
        }
        BoardText(when {
            model.online -> "已连接"
            model.busy -> "连接中"
            else -> "离线"
        }, u * 8)
    }
}
