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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions

// --- 运行证据与今日统计 --- //

/** 只有协议提供匹配账号的在线回执才能展示在线。 */
@Composable
private fun BotCard(model: BoardModel) {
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
    if (model.appearance == Appearance.Lian) BlossomStatus(title, model.botStatus?.onlineQq)
    Panel(MaterialTheme.colorScheme.primaryContainer) {
        if (model.appearance != Appearance.Lian) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Portrait(56.dp)
                Column(Modifier.weight(1f)) {
                    Text(title,style = MaterialTheme.typography.headlineSmall,fontWeight = FontWeight.Bold)
                    model.botStatus?.onlineQq?.takeIf { it.isNotBlank() }?.let { Text(it) }
                }
            }
        }
        if (!model.online) Text("离线快照 · 禁止远程写入")
        if (evidence != null && !evidence.isNull("uptimeMs")) {
            val minutes = evidence.getLong("uptimeMs") / 60000
            Fact("已运行", "${minutes / 60} 小时 ${minutes % 60} 分钟")
        }
        // 首屏优先显示当前状态与今日概览，排障信息按需展开。
        var expanded by remember { mutableStateOf(false) }
        TextButton({ expanded = !expanded }) { Text(if (expanded) "收起运行详情" else "运行详情") }
        if (expanded) {
            Fact("控制台", if (model.online) "请求正常" else "未连接")
            Fact("进程", when(snapshot?.running) { true -> "运行中"; false -> "未运行"; null -> "未知" })
            Fact("协议", listOfNotNull(snapshot?.protocol,adapter.takeUnless { it == "未知" }).joinToString(" · ").ifBlank { "未知" })
            Fact("账号",account)
            Fact("维护模式", when(snapshot?.maintenance) { true -> "开启"; false -> "关闭"; null -> "未知" })
            Fact("数据时间", snapshot?.let { localTime(it.at) } ?: "暂无快照")
        }
    }
}

/** 首页按服务器接收日展示统计，用相同时间和指标进入追踪。 */
@Composable
fun Overview(model: BoardModel) {
    BotCard(model)
    val board = model.dashboard
    if (model.online && board == null) {
        OutlinedButton(model::refresh,Modifier.fillMaxWidth(),enabled = !model.busy) {
            Text(if (model.busy) "正在加载今日概览…" else "重新加载今日概览")
        }
    }
    if (board != null) {
        val info = board.today
        val today = info.getJSONObject("today")
        Heading("今日概览")
        Hint(info.getString("timeZone") + " · 按接收时间统计")
        if (info.getBoolean("incomplete")) Text("部分证据缺失，统计可能不完整")
        // 未参与的会话只记录匿名总数，不把它们混入能下钻查看的有效消息。
        val day = java.time.Instant.ofEpochMilli(today.getLong("from"))
            .atZone(java.time.ZoneId.of(info.getString("timeZone"))).toLocalDate().toString()
        val skipped = info.rows("daily").firstOrNull { it.getString("day") == day }?.getLong("anonymous") ?: 0L
        if (today.getLong("received") == 0L) {
            Hint("今天还没有可追踪的消息。已开启参与的群聊和私聊收到新消息后会在这里显示。")
        }
        if (skipped > 0) Hint("未开启参与的会话另有 $skipped 条消息，仅计数，不保存明细。")
        val metrics = listOf("received" to "有效接收","replied" to "确认回复","failed" to "应答失败","latency" to "平均耗时")
        metrics.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp),modifier = Modifier.height(IntrinsicSize.Min)) {
                pair.forEach { (key,label) ->
                    Surface(onClick = {
                        model.search(Query(filters=mapOf("metric" to key,"range" to "today"),snapshot=info.getLong("now")))
                    },modifier=Modifier.weight(1f).fillMaxHeight(),shape=boardShape(18.dp)) {
                        Column(Modifier.padding(15.dp)) {
                            Hint(label)
                            val value = if (key != "latency") today.label(key) else if (today.isNull("averageMs")) "—" else today.label("averageMs")+" ms"
                            Text(value,style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)
                        }
                    }
                }
            }
        }
        Panel {
            for ((key,label) in listOf("lastReceivedAt" to "最近接收","lastConfirmedAt" to "最近回复")) {
                Fact(label,if (info.isNull(key)) "暂无记录" else localTime(info.getLong(key)))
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
    Panel {
        Text("操作回执",fontWeight=FontWeight.Bold)
        Hint((receipt?.optString("id") ?: model.operationId).take(12))
        if (receipt != null) {
            val steps = receipt.getJSONArray("steps")
            repeat(steps.length()) { Text("${it+1} · " + steps.getString(it)) }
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
    val state = model.controls
    val enabled = model.online && !model.busy && model.operationId.isEmpty()
    val maintenance = model.profile?.snapshot?.maintenance
    val label = if (maintenance == true) "关闭维护模式" else "开启维护模式"
    // 执行操作前保留目标账号和进程状态，详细运行数据由首页展示。
    val snapshot = model.profile?.snapshot
    Panel(MaterialTheme.colorScheme.primaryContainer) {
        model.botStatus?.onlineQq?.takeIf { it.isNotBlank() }?.let { Fact("在线 QQ", it) }
        Fact("机器人服务", when (snapshot?.running) { true -> "运行中"; false -> "未运行"; null -> "未知" })
    }
    Receipt(model)
    Panel {
        Heading("维护模式")
        Hint("开启时暂停部分业务回复，保留状态查询。")
        FilledTonalButton({ model.requestControl("maintenance",label,maintenance != true) },Modifier.fillMaxWidth(),
            enabled=enabled && state != null && maintenance != null) { Text(label) }
        if (state == null && model.online) TextButton(model::refresh,enabled=!model.busy) {
            Text(if (model.busy) "正在加载控制项…" else "重新加载控制项")
        }
    }
    if (state == null) return
    val managed = state.getBoolean("managed")
    Panel {
        Heading("机器人服务")
        if (!managed) Hint("此服务器不支持受管服务操作")
        listOf("start" to "启动","stop" to "停止","restart" to "重启").forEach { (key,text) ->
            OutlinedButton({model.requestControl(key,text+"机器人服务")},Modifier.fillMaxWidth(),
                enabled=enabled && managed && (key!="start" || model.profile?.snapshot?.running==false)) { Text(text+"机器人") }
        }
    }
    MenuRow(Icons.Outlined.Person,"群聊与私聊","单群功能、人格、回复概率与私聊权限") { model.navigate(Page.Groups) }
    Panel {
        Heading("回复频率")
        val current=state.getInt("maxPerMinute")
        var rate by remember(current) { mutableStateOf(current.toString()) }
        OutlinedTextField(rate,{rate=it},label={Text("每分钟最多回复次数")},singleLine=true,
            keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number),modifier=Modifier.fillMaxWidth())
        val value=rate.toIntOrNull()
        Button({model.requestControl("rate","每分钟最多回复 $rate 次",value)},enabled=enabled && value!=null && value>0 && value!=current) {Text("应用频率")}
    }
    Panel {
        Heading("协议与账号")
        val sl=state.getString("provider")=="sl"
        val next=if (sl) "NapCat" else "SnowLuma"
        Hint("当前使用 ${if (sl) "SnowLuma" else "NapCat"}。切换可能中断连接，登录后请核对顶部账号。")
        OutlinedButton({model.requestControl("protocol","停止当前协议并切换至 $next",if(sl) "napcat" else "sl")},enabled=enabled && managed){Text("切换至 $next")}
        OutlinedButton({model.requestControl("protocolRestart","重启当前协议，机器人可能短暂离线")},enabled=enabled && managed){Text("重启当前协议")}
        TextButton({model.openTool(Tool.Account)},enabled=enabled){Text("扫码登录与协议确认")}
        if (sl) Button({model.requestControl("connect","核对 SnowLuma 账号并接入机器人")},enabled=enabled && managed){Text("核对并连接账号")}
    }
}

/** 共享原有参与事务，不改变未配置群的默认值。 */
@Composable
fun Groups(model: BoardModel) {
    Receipt(model)
    val state = model.controls ?: return
    val active=model.online && !model.busy && model.operationId.isEmpty()
    val policy=state.getJSONObject("policy")
    val privateOn=policy.getBoolean("privateEnabled")
    Panel {
        Fact("全局私聊",if(privateOn) "已开启" else "已关闭")
        OutlinedButton({model.requestControl("private",if(privateOn) "关闭所有私聊" else "开启所有私聊",!privateOn)},enabled=active){Text(if(privateOn) "关闭私聊" else "开启私聊")}
        OutlinedButton({ model.navigate(Page.PrivateDetail) }, enabled = active) { Text("私聊详细设置") }
    }
    val groups=policy.getJSONObject("groups")
    val names=state.getJSONObject("groups")
    val ids = (groups.keys().asSequence() + policy.getJSONObject("abusiveGroups").keys().asSequence())
        .distinct().sortedWith(compareBy<String> { it.length }.thenBy { it }).toList()
    Heading("群聊参与 · "+ids.size)
    AddGroup(model, ids)
    if(ids.isEmpty()) Hint("暂无已配置的群聊")
    ids.forEach { id ->
        val title=names.optString(id).ifBlank { "群聊" }+" · "+id
        val on=groups.optBoolean(id)
        Panel {
            Text(title)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilledTonalButton({ model.editGroup(id) }, enabled = active) { Text("详细设置") }
                if (groups.has(id)) OutlinedButton({model.requestControl("group",(if(on) "关闭 " else "开启 ")+title,!on,id)},enabled=active){Text(if(on) "关闭参与" else "开启参与")}
            }
        }
    }
}
