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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.text.font.FontFamily

// --- 筛选与翻页 --- //

/** 选项来自服务端字典，组合查询时只传枚举键。 */
@Composable
private fun Choice(label: String, options: Map<String,String>, value: String?, change: (String)->Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton({expanded = true}) { Text(label+" · "+(options[value] ?: "全部")) }
        DropdownMenu(expanded,{expanded=false}) {
            DropdownMenuItem({Text("全部")},{change(""); expanded=false})
            options.forEach { (key,title) ->
                DropdownMenuItem({Text(title)},{change(key); expanded=false})
            }
        }
    }
}

/** 将服务器提供的筛选标签转为本地菜单。 */
private fun JSONObject.labels(): Map<String,String> = keys().asSequence().associateWith { getString(it) }

/** 将四个日志栏目固定在结果列表上方，筛选或滚动后仍能直接切换。 */
@Composable
fun LogSections(model: BoardModel) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 18.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Section.entries.forEach { section ->
            FilterChip(model.query.section == section,{
                model.search(Query(section,if(section==Section.Messages) mapOf("range" to "today") else emptyMap()))
            },{Text(section.label)},enabled=model.online && !model.busy)
        }
    }
}

/** 浏览时保留已应用条件，输入不会在打字期间触发查询。 */
@Composable
private fun Filters(model: BoardModel) {
    val query = model.query
    val data = model.traces?.result
    var open by remember(query) { mutableStateOf(false) }
    var values by remember(query) { mutableStateOf(query.filters) }
    val raw = query.section == Section.Raw
    Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
        TextButton({open=!open}) {Text(if(open) "收起筛选" else "组合筛选")}
        TextButton({model.search(Query(query.section,emptyMap()))},enabled=!model.busy && model.online) {Text("清除条件")}
    }
    if (!open) return
    Panel {
        if (!raw) Choice("时间",mapOf("10m" to "十分钟","1h" to "一小时","today" to "今天","yesterday" to "昨天","custom" to "自定义"),
            values["range"]) { values=values+("range" to it) }
        val fields=mutableMapOf<String,String>()
        if (values["range"]=="custom") fields.putAll(mapOf("from" to "起始时间（毫秒）","to" to "结束时间（毫秒）"))
        when (query.section) {
            Section.Messages -> {
                Choice("会话",mapOf("private" to "私聊","group" to "群聊"),values["session"]) { values=values+("session" to it) }
                val filters=data?.getJSONObject("filters")
                if (filters != null) for ((key,name,title) in listOf(Triple("status","statusLabels","状态"),Triple("trigger","triggerLabels","触发"),
                    Triple("messageType","typeLabels","类型"),Triple("reason","reasonLabels","原因"))) {
                    Choice(title,filters.getJSONObject(name).labels(),values[key]) { values=values+(key to it) }
                }
                fields.putAll(mapOf("channelId" to "群号","sender" to "发送者","taskId" to "资源任务编号"))
                FilterChip(values["all"]=="1",{values=values+("all" to if(values["all"]=="1") "0" else "1")},{Text("包含普通跳过")})
            }
            Section.Incidents,Section.Activity -> {
                if (data!=null) Choice("类别",data.getJSONObject("categories").labels(),values["category"]) {values=values+("category" to it)}
                if (query.section==Section.Incidents) Choice("状态",mapOf("pending" to "仍需处理","recovered" to "已恢复","unknown" to "未知","known" to "已知悉"),values["filter"]) {values=values+("filter" to it)}
            }
            Section.Raw -> {
                Choice("级别",mapOf("I" to "信息","D" to "调试","W" to "警告","E" to "错误"),values["levels"]) {values=values+("levels" to it)}
                fields.putAll(mapOf("module" to "模块","q" to "关键词"))
                FilterChip(values["errorsOnly"]=="1",{values=values+("errorsOnly" to if(values["errorsOnly"]=="1") "" else "1")},{Text("仅错误")})
            }
        }
        fields.forEach { (key,title) ->
            OutlinedTextField(values[key].orEmpty(),{values=values+(key to it.take(128))},label={Text(title)},singleLine=true)
        }
        Button({open=false;model.search(Query(query.section,values.filterValues { it.isNotBlank() }))},enabled=model.online && !model.busy){Text("应用筛选")}
    }
}

/** 与后端返回的每页条数保持一致。 */
@Composable
private fun Pager(data: JSONObject, enabled: Boolean, move: (Int)->Unit) {
    val total=data.getInt("total")
    val page=data.getInt("page")
    val limit=data.getInt("limit")
    if(total<=limit && page==1) return
    Row(horizontalArrangement=Arrangement.spacedBy(6.dp)) {
        TextButton({move(page-1)},enabled=enabled && page>1){Text("上一页")}
        TextButton({move(page+1)},enabled=enabled && page*limit<total){Text("下一页")}
    }
    Hint("第 $page 页 · 共 $total 条")
}

// --- 四栏与时间线 --- //

/** 优先展示主结论，技术编号只在详情按需展开。 */
@Composable
private fun Timeline(model: BoardModel) {
    val context=LocalContext.current
    var technical by remember { mutableStateOf(false) }
    val line=model.selected ?: return
    Panel(MaterialTheme.colorScheme.primaryContainer) {
        Heading(line.status)
        Text(line.reason)
        Text(line.channel+" · "+localTime(line.time))
        TextButton({technical=!technical}) {Text(if(technical) "收起技术详情" else "技术详情")}
        if (technical) Text(line.id,fontFamily=FontFamily.Monospace)
    }
    Panel {
        Heading("处理时间线")
        model.steps.forEachIndexed { index, step ->
            HorizontalDivider()
            Text("${index+1}   "+step.title,fontWeight=FontWeight.SemiBold)
            Hint(localTime(step.at)+" · "+step.detail)
            if (technical) Text(step.code,fontFamily=FontFamily.Monospace)
            if (step.task.isNotBlank()) Text("关联任务 · "+step.task)
        }
    }
    Hint("普通跳过保留 24 小时，其他明细最长 3 天，容量触顶可能提前清理。")
    Button({model.copyTrace { copyText(context,it) }},enabled=model.online && !model.busy){Text("复制单条脱敏记录")}
}

/** 同一套四问用于动态和异常详情。 */
@Composable
private fun Explanation(row: JSONObject) {
    Heading(row.getString("title"))
    for ((key,title) in mapOf("reason" to "原因","impact" to "影响","action" to "建议")) {
        Hint(title)
        Text(row.getString(key))
    }
}

/** 追踪不可用时仍可切换到原始日志。 */
@Composable
fun Logs(model: BoardModel) {
    if (model.page == Page.Detail) { Timeline(model); return }
    if (model.page == Page.Incident) { Incident(model); return }
    Filters(model)
    val page=model.traces
    if (page==null) {
        if (model.online && !model.busy) Button(model::refresh){Text("读取记录")}
        return
    }
    val data=page.result
    val query=model.query
    if(query.section==Section.Raw) {
        val config=data.optJSONObject("config")
        if (config==null) { Hint("原始日志暂不可用，请稍后刷新"); return }
        val debug=config.getBoolean("enabled")
        FilterChip(model.rawAuto,{model.rawAuto=!model.rawAuto},{Text("前台自动刷新 · 30 秒")})
        OutlinedButton({model.prompt=Prompt.Debug},enabled=!model.busy) { Text(if(debug) "关闭调试日志" else "开启调试日志") }
        if (model.rawAuto && data.getInt("newCount") > 0) Hint("新增 "+data.getInt("newCount")+" 行")
        Hint("最近 "+data.getJSONArray("lines").length()+" 行 · 共 "+data.getInt("total")+" 行")
        val lines=data.getJSONArray("lines")
        SelectionContainer { Text(List(lines.length()){lines.getString(it)}.joinToString("\n"),fontFamily=FontFamily.Monospace,
            style=MaterialTheme.typography.bodySmall) }
        return
    }
    Hint(data.getString("timeZone")+" · 共 "+data.getInt("total")+" 条")
    if(data.getBoolean("incomplete")) Text("部分证据缺失，请结合原始日志核对")
    if(query.section==Section.Incidents) {
        val stats=data.getJSONObject("stats")
        Panel {
            Heading("异常趋势")
            Fact("事件总数",stats.label("count"))
            Fact("仍需处理",stats.label("pending"))
            Fact("影响群数",stats.label("groups"))
            Trend(stats.rows("bins").map{it.getInt("count")})
            Hint("所选时间内按时间顺序分为 12 段 · 明细最长 3 天")
        }
    }
    if (data.getInt("total")==0) Panel { Text("当前条件下暂无记录"); Hint("请核对时间、参与设置和保留范围。") }
    when(query.section) {
        Section.Messages -> {
            val metric=query.filters["metric"]
            if(metric!=null) Text(mapOf("received" to "有效接收","failed" to "应答失败","replied" to "确认回复","latency" to "平均耗时样本")[metric].orEmpty())
            if(query.filters.containsKey("incident")) Hint("筛选中 · 关联异常的消息")
            if(query.filters.containsKey("taskId")) Hint("筛选中 · 关联资源任务")
            page.lines.forEach { line ->
                Surface(onClick={model.openTrace(line)},modifier=Modifier.fillMaxWidth(),shape=RoundedCornerShape(18.dp)) {
                    Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(6.dp)) {
                        Text(line.channel,fontWeight=FontWeight.Bold)
                        Hint(localTime(line.time))
                        Text(line.status,color=MaterialTheme.colorScheme.primary)
                        Text(line.reason)
                    }
                }
            }
        }
        Section.Activity -> data.rows("items").forEach { row ->
            Panel { Hint(localTime(row.getLong("at"))); Explanation(row) }
        }
        Section.Incidents -> data.rows("items").forEach { IncidentRow(model,it) }
        Section.Raw -> Unit
    }
    Pager(data,!model.busy) { model.search(query.copy(page=it,snapshot=data.getJSONObject("window").getLong("snapshot"))) }
}

// --- 异常归并及证据 --- //

/** 展示恢复判定与知悉状态，两者含义独立。 */
@Composable
fun IncidentRow(model: BoardModel, row: JSONObject) {
    MenuRow(Icons.Outlined.Warning,row.getString("title"),
        row.getString("stateLabel")+" · "+row.getInt("count")+" 次"+if(row.getBoolean("known")) " · 已知悉" else "") {
        model.openIncident(row.getString("id"))
    }
}

/** 只按所选异常和群的真实关联消息下钻。 */
@Composable
private fun Incident(model: BoardModel) {
    val data=model.incident ?: return
    val row=data.getJSONObject("item")
    val id=row.getString("id")
    val context=LocalContext.current
    val enabled=model.online && !model.busy
    Panel(MaterialTheme.colorScheme.primaryContainer) {
        Text(row.getString("stateLabel"),fontWeight=FontWeight.Bold)
        Explanation(row)
    }
    Panel {
        Fact("首次",localTime(row.getLong("firstAt")))
        Fact("最近",localTime(row.getLong("lastAt")))
        Fact("影响群数",row.label("groupCount"))
        Fact("发生次数",row.label("count"))
        Fact("失败",row.label("failures"))
        Fact("本次恢复",row.label("recoveries"))
        Fact("未知",row.label("unknown"))
        if(!row.isNull("resolvedAt")) Fact("服务恢复",localTime(row.getLong("resolvedAt")))
    }
    val known=row.getBoolean("known")
    Button({model.incidentPage(1,true)},enabled=enabled && !known){Text(if(known) "已知悉" else "标记知悉 · 所有设备")}
    val related=mapOf("incident" to id,"range" to "all")
    OutlinedButton({model.search(Query(filters=related))},enabled=enabled){Text("查看关联消息 · "+row.label("traceCount"))}
    TextButton({
        when(row.getString("destination")) {
            "resource" -> model.navigate(Page.Resources)
            "control" -> model.navigate(Page.Control)
            "ai-model-api" -> openWeb(context,model,"ai-model-api")
            else -> openWeb(context,model,"settings")
        }
    },enabled=enabled){Text("前往对应设置")}
    data.rows("items").forEach { group ->
        MenuRow(Icons.Outlined.Person,group.getString("name"),group.label("count")+" 次") {
            model.search(Query(filters=related+("channelId" to group.getString("id"))))
        }
    }
    Pager(data,enabled) { model.incidentPage(it) }
}
