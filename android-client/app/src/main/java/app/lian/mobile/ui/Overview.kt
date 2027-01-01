package app.lian.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.lian.mobile.*
import app.lian.mobile.data.*
import org.json.JSONObject
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import java.time.DateTimeException
import java.time.Instant
import java.time.ZoneId

// --- 运行证据与今日统计 --- //

/** 只有协议提供匹配账号的在线回执才能展示在线。 */
@Composable
private fun BotCard(model: BoardModel) {
    val station = LocalAppearance.current == Appearance.Endfield
    val snapshot = model.profile?.snapshot
    val evidence = model.botStatus?.evidence
    val account = when (evidence?.optString("account")) {
        "online" -> "已核对在线"
        "offline" -> "账号离线"
        "mismatch" -> "登录账号不匹配"
        else -> "尚未确认"
    }
    val adapter = when (evidence?.optString("adapter")) {
        "connected" -> "已连接"
        "connecting" -> "连接中"
        "offline" -> "已断开"
        else -> "未知"
    }
    val title = when {
        !model.online -> if (model.busy) "连接中" else "无法连接"
        snapshot == null -> "状态未知"
        !snapshot.running -> "服务已停止"
        snapshot.maintenance -> "维护中"
        account == "已核对在线" -> "在线"
        adapter == "连接中" -> adapter
        else -> account
    }
    val uptime = (evidence?.opt("uptimeMs") as? Number)?.toLong()?.takeIf { it >= 0 }?.let {
        val minutes = it / 60_000
        "${minutes / 60} 小时 ${minutes % 60} 分钟"
    }
    val details: @Composable () -> Unit = {
        Fact("控制台", if (model.online) "请求正常" else "未连接")
        Fact("进程", when(snapshot?.running) { true -> "运行中"; false -> "未运行"; null -> "未知" })
        Fact("协议", listOfNotNull(snapshot?.protocol,adapter.takeUnless { it == "未知" }).joinToString(" · ").ifBlank { "未知" })
        Fact("账号",account)
        Fact("维护模式", when(snapshot?.maintenance) { true -> "开启"; false -> "关闭"; null -> "未知" })
        Fact("数据时间", snapshot?.let { localTime(it.at) } ?: "暂无快照")
    }
    if (!station) {
        PortraitBot(model, title, uptime, details)
        return
    }
    Panel {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Portrait(48.dp)
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = amber)
                model.botStatus?.onlineQq?.takeIf { it.isNotBlank() }?.let { Text(it) }
            }
        }
        if (!model.online) Text("离线快照 · 禁止远程写入")
        if (uptime != null) Fact("已运行", uptime)
        HorizontalDivider()
        details()
    }
}

/** 首页按服务器接收日展示统计，用相同时间和指标进入追踪。 */
@Composable
fun Overview(model: BoardModel) {
    val board = model.dashboard
    val station = LocalAppearance.current == Appearance.Endfield
    AdaptiveSections(.39f, left = {
        BotCard(model)
        if (station && board != null) RecentMessageTimes(board.today)
    }, right = {
        if (station && !model.online) Hint("重新连接后可查看今日概览和最近动态。")
        DailyStats(model, board, station)
    })
}

/** 最近接收与最近回复使用同一份服务端快照。 */
@Composable
private fun RecentMessageTimes(info: JSONObject) {
    Panel {
        for ((key,label) in listOf("lastReceivedAt" to "最近接收","lastConfirmedAt" to "最近回复")) {
            Fact(label,if (info.isNull(key)) "暂无记录" else localTime(info.getLong(key)))
        }
    }
}

/** 服务器和手机的时区库可能不同。无法还原服务器日期时不猜测匿名计数所属的日期。 */
internal fun receptionDay(from: Long, timeZone: String): String? = try {
    Instant.ofEpochMilli(from).atZone(ZoneId.of(timeZone)).toLocalDate().toString()
} catch (_: DateTimeException) {
    null
}

/** 指标和动态共用当前快照，离线状态不保留受保护的详情。 */
@Composable
private fun DailyStats(model: BoardModel, board: Dashboard?, station: Boolean) {
    if (model.online && board == null) {
        OutlinedButton(model::refresh,Modifier.fillMaxWidth(),enabled = !model.busy) {
            Text(if (model.busy) "正在加载今日概览…" else "重新加载今日概览")
        }
    }
    if (board != null) {
        val info = board.today
        val today = info.getJSONObject("today")
        val timeZone = info.getString("timeZone")
        val day = receptionDay(today.getLong("from"), timeZone)
        if (!station) {
            PortraitStats(model, board, day, timeZone)
            return
        }
        Heading("今日概览")
        Hint(if (day == null) "无法识别服务器时区，暂不显示未参与会话的计数。" else "$timeZone · 按接收时间统计")
        if (info.getBoolean("incomplete")) Text("部分证据缺失，统计可能不完整")
        // 未参与的会话只记录匿名总数，不把它们混入能下钻查看的有效消息。
        if (today.getLong("received") == 0L) {
            Hint("今天还没有可追踪的消息。已开启参与的群聊和私聊收到新消息后会在这里显示。")
        }
        if (day != null) {
            val skipped = info.rows("daily").firstOrNull { it.getString("day") == day }?.getLong("anonymous") ?: 0L
            if (skipped > 0) Hint("未开启参与的会话另有 $skipped 条消息，仅计数，不保存明细。")
        }
        val metrics = listOf("received" to "有效接收","replied" to "确认回复","failed" to "应答失败","latency" to "平均耗时")
        metrics.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp),modifier = Modifier.height(IntrinsicSize.Min)) {
                pair.forEach { (key,label) ->
                    Surface(onClick = {
                        model.search(Query(filters=mapOf("metric" to key,"range" to "today"),snapshot=info.getLong("now")))
                    },modifier=Modifier.weight(1f).fillMaxHeight(),shape=boardShape(18.dp)) {
                        Column(Modifier.padding(11.dp)) {
                            Hint(label)
                            val value = if (key != "latency") today.label(key) else if (today.isNull("averageMs")) "—" else today.label("averageMs")+" ms"
                            val tone = when {
                                key == "failed" && today.optLong("failed") > 0 -> MaterialTheme.colorScheme.error
                                key == "received" -> amber
                                key == "replied" -> diskTint
                                else -> LocalContentColor.current
                            }
                            Text(value, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = tone)
                        }
                    }
                }
            }
        }
        val focus = info.rows("focus")
        if (focus.isNotEmpty()) Heading("仍需处理")
        focus.take(3).forEach { IncidentRow(model,it) }
        // 每条动态没有单独的详情页，整组只需一个入口。
        Panel {
            Heading("最近动态")
            board.recent.take(3).forEach { row ->
                Text(row.getString("title"))
                Hint(localTime(row.getLong("at")))
            }
            if (board.recent.isEmpty()) Hint("今日暂无运行动态")
            else TextButton({ model.search(Query(Section.Activity)) }, enabled = model.online && !model.busy) {
                Text("查看全部动态")
            }
        }
    }
}

// --- 控制操作 --- //

/** 一次仅显示当前设备最后一条回执，未确认时保留查询入口。 */
@Composable
internal fun Receipt(model: BoardModel) {
    val receipt = model.controls?.optJSONObject("operation")
    if (receipt == null && model.operationId.isBlank()) return
    if (LocalAppearance.current != Appearance.Endfield) {
        PortraitReceipt(model, receipt)
        return
    }
    Panel {
        Text("操作回执",fontWeight=FontWeight.Bold)
        Hint((receipt?.optString("id") ?: model.operationId).take(12))
        if (receipt != null) {
            val steps = receipt.optJSONArray("steps")
            if (steps != null) repeat(steps.length()) { index ->
                val text = steps.opt(index) as? String
                if (text != null) Text("${index + 1} · $text")
            }
            Text(when(receipt.getString("state")) {
                "confirmed" -> "已确认"
                "failed" -> "执行失败"
                "running" -> "执行中，请稍候"
                else -> "结果未知，请核对现场"
            }, color=MaterialTheme.colorScheme.primary)
        }
        TextButton(model::refresh,enabled = model.online && !model.busy) { Text("重新查询结果") }
    }
}

/** 可见目标和影响范围都要在确认弹窗复述，禁用不可用的受管服务。 */
@Composable
fun Control(model: BoardModel) {
    if (LocalAppearance.current == Appearance.Endfield) {
        StationControl(model)
        return
    }
    val state = model.controls
    val enabled = model.online && !model.busy && model.operationId.isEmpty()
    val maintenance = model.profile?.snapshot?.maintenance
    val label = if (maintenance == true) "关闭维护模式" else "开启维护模式"
    PortraitControlAccount(model)
    if (state != null) {
        val policy = state.getJSONObject("policy")
        val groups = policy.getJSONObject("groups")
        val joined = groups.keys().asSequence().count { groups.getBoolean(it) }
        val privateState = if (policy.getBoolean("privateEnabled")) "开启" else "关闭"
        MenuRow(Icons.Outlined.Person, "群聊与私聊", "$joined 个群已参与 · 私聊已$privateState") {
            model.navigate(Page.Groups)
        }
    }
    Panel {
        PortraitActionLine(280.dp, content = { modifier ->
            Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Heading("维护模式")
                Hint(if (maintenance == true) "部分业务回复已暂停，状态查询可用。" else "开启后暂停部分业务回复，保留状态查询。")
            }
        }, action = { modifier ->
            FilledTonalButton({ model.requestControl("maintenance", label, maintenance != true) },
                modifier = modifier, enabled = enabled && state != null && maintenance != null,
                contentPadding = PaddingValues(horizontal = 15.dp, vertical = 9.dp)) { Text(label) }
        })
        if (state != null) {
            HorizontalDivider()
            ReplyRate(model, state.get("maxPerMinute").toString(), enabled)
        }
        if (state == null && model.online) TextButton(model::refresh,enabled=!model.busy) {
            Text(if (model.busy) "正在加载控制项…" else "重新加载控制项")
        }
    }
    Receipt(model)
    if (state == null) return
    PortraitService(model, state, enabled)
    Panel { ProtocolControls(model, state, enabled) }
}

/** 频率始终提交已校验的正整数；横屏将确认入口与输入框并排。 */
@Composable
internal fun ReplyRate(
    model: BoardModel,
    current: String,
    enabled: Boolean,
    draft: MutableState<String> = remember(current) { mutableStateOf(current) }
) {
    val station = LocalAppearance.current == Appearance.Endfield
    var rate by draft
    val value = replyRateValue(rate)
    val canApply = enabled && value != null && value != current.toLongOrNull()
    val invalid = rate != current && value == null
    val submit = { model.requestControl("rate", "每分钟最多回复 $rate 次", value) }
    if (!station) {
        Heading("回复频率")
        PortraitActionLine(276.dp, content = { modifier ->
            OutlinedTextField(rate, { rate = it }, label = { Text("每分钟最多回复次数") },
                isError = invalid, singleLine = true, enabled = enabled,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = modifier)
        }, action = { modifier ->
            Button(submit, modifier, enabled = canApply, contentPadding = PaddingValues(horizontal = 16.dp)) { Text("应用频率") }
        })
        if (invalid) Hint("请输入 1 至 9007199254740991 之间的整数。")
        return
    }
    val scale = LocalDensity.current.fontScale
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val wide = maxWidth >= 350.dp * scale
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            if (wide) Column(Modifier.weight(1f)) {
                Heading("回复频率")
                Hint("当前每分钟最多回复 $current 次")
            }
            OutlinedTextField(rate, { rate = it }, label = { Text("每分钟上限") }, singleLine = true, enabled = enabled,
                isError = invalid, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = if (wide) Modifier.width(123.dp * scale) else Modifier.weight(1f))
            Button(submit, enabled = canApply, shape = boardShape(5.dp),
                contentPadding = PaddingValues(horizontal = 13.dp)) { Text("应用频率") }
        }
    }
    if (invalid) Hint("请输入 1 至 9007199254740991 之间的整数。")
}

/** 协议的切换、重启与登录在两个主题下都走原有确认流程。 */
@Composable
internal fun ProtocolControls(model: BoardModel, state: JSONObject, enabled: Boolean) {
    val managed = state.getBoolean("managed")
    val sl = state.getString("provider") == "sl"
    val next = if (sl) "NapCat" else "SnowLuma"
    val station = LocalAppearance.current == Appearance.Endfield
    if (!station) {
        Heading("协议与账号")
        Hint("当前使用 ${if (sl) "SnowLuma" else "NapCat"}。登录后请核对在线账号。")
        FilledTonalButton({ model.openTool(Tool.Account) }, Modifier.fillMaxWidth(), enabled = enabled) {
            Text("扫码登录与协议确认")
        }
        HorizontalDivider()
        if (!managed) {
            Hint(if (sl) "此服务器不支持远程接入机器人、切换或重启协议。" else "此服务器不支持远程切换或重启协议。")
            return
        }
        if (sl) Button({ model.requestControl("connect", "核对 SnowLuma 账号并接入机器人") },
            enabled = enabled) { Text("核对并连接账号") }
        Hint("切换或重启协议可能暂时中断连接。")
        PortraitActions {
            OutlinedButton({ model.requestControl("protocol", "停止当前协议并切换至 $next", if (sl) "napcat" else "sl") },
                enabled = enabled) { Text("切换至 $next") }
            OutlinedButton({ model.requestControl("protocolRestart", "重启当前协议，机器人可能短暂离线") },
                enabled = enabled) { Text("重启当前协议") }
        }
        return
    }
    if (!managed) Hint("此服务器不支持切换或重启协议。")
    Hint("当前使用 ${if (sl) "SnowLuma" else "NapCat"}。切换可能中断连接，登录后请核对在线账号。")
    OutlinedButton({model.requestControl("protocol","停止当前协议并切换至 $next",if(sl) "napcat" else "sl")},enabled=enabled && managed){Text("切换至 $next")}
    OutlinedButton({model.requestControl("protocolRestart","重启当前协议，机器人可能短暂离线")},enabled=enabled && managed){Text("重启当前协议")}
    TextButton({model.openTool(Tool.Account)},enabled=enabled){Text("扫码登录与协议确认")}
    if (sl) Button({model.requestControl("connect","核对 SnowLuma 账号并接入机器人")},enabled=enabled && managed){Text("核对并连接账号")}
}

// --- 群聊管理 --- //

/** 共享原有参与事务，不改变未配置群的默认值。 */
@Composable
fun Groups(model: BoardModel) {
    if (LocalAppearance.current == Appearance.Endfield) {
        StationGroups(model)
        return
    }
    val state = model.controls
    if (state == null) {
        Receipt(model)
        if (model.online && !model.busy) OutlinedButton(model::refresh) { Text("重新加载群设置") }
        return
    }
    val active=model.online && !model.busy && model.operationId.isEmpty()
    val policy=state.getJSONObject("policy")
    val privateOn=policy.getBoolean("privateEnabled")
    val groups=policy.getJSONObject("groups")
    val names=state.getJSONObject("groups")
    val ids = remember(state) { managedGroupIds(policy) }
    Panel {
        PortraitActionLine(260.dp, content = { modifier ->
            Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Heading("全局私聊")
                Hint(if (privateOn) "已开启" else "已关闭")
            }
        }, action = { modifier ->
            OutlinedButton({ model.requestControl("private", if (privateOn) "关闭所有私聊" else "开启所有私聊", !privateOn) },
                modifier = modifier, enabled = active) { Text(if (privateOn) "关闭私聊" else "开启私聊") }
        })
        HorizontalDivider()
        TextButton({ model.navigate(Page.PrivateDetail) }, Modifier.fillMaxWidth(), enabled = active) {
            Text("私聊详细设置")
        }
    }
    Receipt(model)
    Panel {
        Heading("群聊参与 · ${ids.size}")
        AddGroup(model, ids)
        Hint(if (ids.isEmpty()) "暂无已配置的群聊。添加后默认关闭参与。" else "已开启 ${ids.count { groups.optBoolean(it) }} 个群，新增群默认关闭参与。")
    }
    ids.forEach { id ->
        val name = names.optString(id).ifBlank { "群聊" }
        val title = "$name · $id"
        val on=groups.optBoolean(id)
        Panel {
            PortraitActionLine(220.dp, content = { modifier ->
                Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Heading(name)
                    Hint(id)
                }
            }, action = { modifier ->
                Box(modifier) {
                    PortraitState(if (on) "已参与" else "未参与", if (on) MaterialTheme.colorScheme.primary
                        else MaterialTheme.colorScheme.onSurfaceVariant)
                }
            })
            PortraitActions {
                FilledTonalButton({ model.editGroup(id) }, enabled = active) { Text("详细设置") }
                if (groups.has(id)) OutlinedButton({model.requestControl("group",(if(on) "关闭 " else "开启 ")+title,!on,id)},enabled=active){Text(if(on) "关闭参与" else "开启参与")}
            }
        }
    }
}

/** 管理列表包括只配置了嘴臭开关的群，按群号位数和字典序稳定排列。 */
internal fun managedGroupIds(policy: JSONObject): List<String> =
    (policy.getJSONObject("groups").keys().asSequence() + policy.optJSONObject("abusiveGroups")?.keys()?.asSequence().orEmpty())
        .distinct().sortedWith(compareBy<String> { it.length }.thenBy { it }).toList()
