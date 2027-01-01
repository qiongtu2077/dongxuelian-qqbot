package app.lian.mobile.ui

import androidx.compose.foundation.layout.*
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
import androidx.compose.ui.Alignment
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
private fun JSONObject.labels(): Map<String,String> = keys().asSequence().mapNotNull { key ->
    (opt(key) as? String)?.let { key to it }
}.toMap()

/** 与服务端 timeRange 一致，只有自定义范围要求两端均为最多十五位的毫秒数。 */
internal fun validLogFilter(values: Map<String, String>): Boolean {
    if (values["range"] != "custom") return true
    val digits = Regex("[0-9]{1,15}")
    val from = values["from"].orEmpty()
    val to = values["to"].orEmpty()
    return digits.matches(from) && digits.matches(to) && from.toLong() < to.toLong()
}

/** 将四个日志栏目固定在结果列表上方，筛选或滚动后仍能直接切换。 */
@Composable
fun LogSections(model: BoardModel) {
    if (LocalAppearance.current == Appearance.Endfield) {
        StationOpsTabs(Section.entries.map { it.label }, model.query.section.ordinal,
            enabled = model.online && !model.busy) { index ->
            val section = Section.entries[index]
            model.search(Query(section, if (section == Section.Messages) mapOf("range" to "today") else emptyMap()))
        }
        return
    }
    PortraitLogSections(model)
}

/** 独立筛选项按按钮实际尺寸换行，避免每个选择器都单独占据一行。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilterChoices(content: @Composable () -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp)) { content() }
}

/** 浏览时保留已应用条件，输入不会在打字期间触发查询。 */
@Composable
internal fun Filters(
    model: BoardModel,
    initiallyOpen: Boolean = false,
    draft: MutableState<Map<String, String>> = remember(model.query) { mutableStateOf(model.query.filters) }
) {
    val query = model.query
    val data = model.traces?.result
    var open by remember(query) { mutableStateOf(initiallyOpen) }
    var values by draft
    val raw = query.section == Section.Raw
    val station = LocalAppearance.current == Appearance.Endfield
    val reset = {
        // 已应用条件本来就为空时，查询对象不会变化，需同步清掉尚未提交的输入。
        values = emptyMap()
        open = initiallyOpen
        model.search(Query(query.section, emptyMap()))
    }
    if (station) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (initiallyOpen) {
                Heading("组合筛选")
                Spacer(Modifier.weight(1f))
            } else TextButton({open=!open}) {Text(if(open) "收起筛选" else "组合筛选")}
            TextButton(reset, enabled = !model.busy && model.online) { Text("清除条件") }
        }
    } else {
        PortraitActions {
            FilledTonalButton({ open = !open }, contentPadding = PaddingValues(horizontal = 15.dp)) {
                Icon(Icons.Outlined.Search, null, Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text(if (open) "收起筛选" else "组合筛选")
            }
            TextButton(reset, enabled = !model.busy && model.online && (query.filters.isNotEmpty() || open)) {
                Text("清除条件")
            }
        }
    }
    if (!open && !initiallyOpen) return
    Panel {
        val fields = buildMap {
            if (values["range"] == "custom") {
                put("from", "起始时间（毫秒）")
                put("to", "结束时间（毫秒）")
            }
            when (query.section) {
                Section.Messages -> {
                    put("channelId", "群号")
                    put("sender", "发送者")
                    put("taskId", "资源任务编号")
                }
                Section.Raw -> {
                    put("module", "模块")
                    put("q", "关键词")
                }
                Section.Incidents, Section.Activity -> Unit
            }
        }
        FilterChoices {
            if (!raw) Choice("时间", mapOf("10m" to "十分钟", "1h" to "一小时", "today" to "今天",
                "yesterday" to "昨天", "custom" to "自定义"), values["range"]) { values += "range" to it }
            when (query.section) {
                Section.Messages -> {
                    Choice("会话", mapOf("private" to "私聊", "group" to "群聊"), values["session"]) { values += "session" to it }
                    val filters = data?.optJSONObject("filters")
                    if (filters != null) for ((key, name, title) in listOf(
                        Triple("status", "statusLabels", "状态"), Triple("trigger", "triggerLabels", "触发"),
                        Triple("messageType", "typeLabels", "类型"), Triple("reason", "reasonLabels", "原因"))) {
                        filters.optJSONObject(name)?.let { labels ->
                            Choice(title, labels.labels(), values[key]) { values += key to it }
                        }
                    }
                    FilterChip(values["all"] == "1", { values += "all" to if (values["all"] == "1") "0" else "1" },
                        { Text("包含普通跳过") })
                }
                Section.Incidents, Section.Activity -> {
                    data?.optJSONObject("categories")?.let { categories ->
                        Choice("类别", categories.labels(), values["category"]) { values += "category" to it }
                    }
                    if (query.section == Section.Incidents) Choice("状态", mapOf("pending" to "仍需处理",
                        "recovered" to "已恢复", "unknown" to "未知", "known" to "已知悉"), values["filter"]) {
                        values += "filter" to it
                    }
                }
                Section.Raw -> {
                    Choice("级别", mapOf("I" to "信息", "D" to "调试", "W" to "警告", "E" to "错误"), values["levels"]) {
                        values += "levels" to it
                    }
                    FilterChip(values["errorsOnly"] == "1",
                        { values += "errorsOnly" to if (values["errorsOnly"] == "1") "" else "1" }, { Text("仅错误") })
                }
            }
        }
        fields.forEach { (key,title) ->
            OutlinedTextField(values[key].orEmpty(), { input ->
                values += key to input.filter { it.code >= 32 }.take(128)
            }, label = { Text(title) }, modifier = Modifier.fillMaxWidth(), singleLine = true)
        }
        val valid = validLogFilter(values)
        if (!valid) Hint("请输入两端的毫秒时间戳，结束时间需晚于起始时间。")
        Button({
            open = false
            val selected = if (values["range"] == "custom") values else values - "from" - "to"
            model.search(Query(query.section, selected.filterValues { it.isNotBlank() }))
        }, modifier = if (station) Modifier else Modifier.fillMaxWidth(),
            enabled = model.online && !model.busy && valid) { Text("应用筛选") }
    }
}

/** 与后端返回的每页条数保持一致。 */
@Composable
internal fun Pager(data: JSONObject, enabled: Boolean, move: (Int)->Unit) {
    val total=data.getInt("total")
    val page=data.getInt("page")
    val limit=data.getInt("limit")
    if(total<=limit && page==1) return
    if (LocalAppearance.current == Appearance.Endfield) {
        Row(horizontalArrangement=Arrangement.spacedBy(6.dp)) {
            TextButton({move(page-1)},enabled=enabled && page>1){Text("上一页")}
            TextButton({move(page+1)},enabled=enabled && page.toLong()*limit<total){Text("下一页")}
        }
        Hint("第 $page 页 · 共 $total 条")
    } else {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
            OutlinedButton({ move(page - 1) }, Modifier.weight(1f), enabled = enabled && page > 1) { Text("上一页") }
            OutlinedButton({ move(page + 1) }, Modifier.weight(1f), enabled = enabled && page.toLong() * limit < total) {
                Text("下一页")
            }
        }
        Hint("第 $page 页 · 共 $total 条")
    }
}

// --- 四栏与时间线 --- //

/** 优先展示主结论，技术编号只在详情按需展开。 */
@Composable
private fun Timeline(model: BoardModel) {
    val context=LocalContext.current
    var technical by remember { mutableStateOf(false) }
    val line=model.selected ?: return
    Panel {
        PortraitActionLine(224.dp, content = { modifier -> Box(modifier) { Heading(line.channel) } },
            action = { modifier -> Box(modifier) { PortraitState(line.status) } })
        Text(line.reason, style = MaterialTheme.typography.bodyLarge)
        Hint(localTime(line.time))
        PortraitActions {
            FilledTonalButton({ model.copyTrace { copyText(context, it) } }, enabled = model.online && !model.busy) {
                Text("复制单条脱敏记录")
            }
            TextButton({ technical = !technical }) { Text(if (technical) "收起技术详情" else "技术详情") }
        }
        if (technical) Text(line.id, fontFamily = FontFamily.Monospace)
    }
    Panel {
        Heading("处理时间线")
        val steps = model.steps
        if (steps.isEmpty()) Hint(if (model.busy) "正在读取处理记录…" else "暂无可显示的处理记录")
        Column {
            steps.forEachIndexed { index, step ->
                PortraitTraceStep(step, index, index == steps.lastIndex, technical)
            }
        }
    }
    Hint("普通跳过保留 24 小时，其他明细最长 3 天，容量触顶可能提前清理。")
}

/** 同一套四问用于动态和异常详情。 */
@Composable
internal fun Explanation(row: JSONObject) {
    Heading(row.getString("title"))
    for ((key,title) in mapOf("reason" to "原因","impact" to "影响","action" to "建议")) {
        Hint(title)
        Text(row.label(key, "暂无说明"))
    }
}

/** 追踪不可用时仍可切换到原始日志。 */
@Composable
fun Logs(model: BoardModel) {
    if (LocalAppearance.current == Appearance.Endfield) {
        if (model.page == Page.Incident) Incident(model) else StationLogs(model)
        return
    }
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
        Panel { RawControls(model, data) }
        if (data.optJSONObject("config") != null) Panel { RawContent(data) }
        return
    }
    PortraitActionLine(275.dp, content = { modifier ->
        Box(modifier) { Heading("${query.section.label} · ${data.getInt("total")} 条") }
    }, action = { modifier ->
        Text(data.getString("timeZone"), modifier, color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodySmall)
    })
    if(data.getBoolean("incomplete")) Text("部分证据缺失，请结合原始日志核对")
    if(query.section==Section.Incidents) {
        IncidentTrend(data)
    }
    if (data.getInt("total")==0) Panel { Text("当前条件下暂无记录"); Hint("请核对时间、参与设置和保留范围。") }
    when(query.section) {
        Section.Messages -> {
            TraceContext(query)
            PortraitTraceList(model, page.lines)
        }
        Section.Activity -> data.rows("items").forEach { row -> PortraitActivity(row) }
        Section.Incidents -> data.rows("items").forEach { IncidentRow(model,it) }
        Section.Raw -> Unit
    }
    Pager(data,!model.busy) { model.search(query.copy(page=it,snapshot=data.getJSONObject("window").getLong("snapshot"))) }
}

/** 调试开关沿用受保护的确认流程，自动刷新只针对前台的原始日志。 */
@Composable
internal fun RawControls(model: BoardModel, data: JSONObject) {
    val config = data.optJSONObject("config")
    if (config == null) { Hint("原始日志暂不可用，请稍后刷新"); return }
    val debug = config.getBoolean("enabled")
    FilterChip(model.rawAuto, { model.rawAuto = !model.rawAuto }, { Text("前台自动刷新 · 30 秒") })
    OutlinedButton({ model.prompt = Prompt.Debug }, enabled = !model.busy) {
        Text(if (debug) "关闭调试日志" else "开启调试日志")
    }
    val newCount = data.optInt("newCount")
    if (model.rawAuto && newCount > 0) Hint("新增 $newCount 行")
    Hint("最近 " + data.getJSONArray("lines").length() + " 行 · 共 " + data.getInt("total") + " 行")
}

/** 日志原文保持等宽排版，并可选中局部文本。 */
@Composable
internal fun RawContent(data: JSONObject) {
    if (data.optJSONObject("config") == null) return
    val lines = data.getJSONArray("lines")
    if (lines.length() == 0) {
        Hint("当前条件下暂无原始日志。")
        return
    }
    val content = remember(data) { List(lines.length()) { lines.getString(it) }.joinToString("\n") }
    SelectionContainer { Text(content, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall) }
}

// --- 异常归并及证据 --- //

/** 关联统计和任务的下钻标签在列表上方始终可见。 */
@Composable
internal fun TraceContext(query: Query) {
    val metric = query.filters["metric"]
    if (metric != null) Text(mapOf("received" to "有效接收", "failed" to "应答失败",
        "replied" to "确认回复", "latency" to "平均耗时样本")[metric].orEmpty())
    if (query.filters.containsKey("incident")) Hint("筛选中 · 关联异常的消息")
    if (query.filters.containsKey("taskId")) Hint("筛选中 · 关联资源任务")
}

/** 异常趋势保持服务端的计数区间及发生顺序。 */
@Composable
internal fun IncidentTrend(data: JSONObject) {
    val stats = data.optJSONObject("stats") ?: return
    Panel {
        Heading("异常趋势")
        val counts = listOf("事件总数" to stats.label("count"), "仍需处理" to stats.label("pending"),
            "影响群数" to stats.label("groups"))
        if (LocalAppearance.current == Appearance.Endfield) counts.forEach { (key, value) -> Fact(key, value) }
        else PortraitFacts(counts)
        val bins = stats.optJSONArray("bins")
        if (bins != null && bins.length() > 0) {
            val counts = (0 until bins.length()).mapNotNull { index ->
                (bins.optJSONObject(index)?.opt("count") as? Number)?.toInt()?.takeIf { it >= 0 }
            }
            // 缺失的区间不能当成零值，也不能移位呈现其他区间。
            if (counts.size == bins.length()) {
                Trend(counts)
                Hint("所选时间内按时间顺序分为 ${counts.size} 段 · 明细最长 3 天")
            } else Hint("趋势采样不完整，仍可查看异常明细。")
        }
    }
}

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
    val data = model.incident
    if (data == null) {
        if (model.online && !model.busy) OutlinedButton(model::refresh) { Text("重试加载异常") }
        return
    }
    val row=data.getJSONObject("item")
    if (LocalAppearance.current == Appearance.Endfield) {
        StationColumns(.45f, detailKey = row.getString("id"), left = { IncidentEvidence(row) },
            right = { IncidentActions(model, data, row) })
        return
    }
    Panel {
        PortraitState(row.getString("stateLabel"))
        Explanation(row)
    }
    Panel { IncidentActions(model, data, row) }
    Panel {
        Heading("影响与恢复")
        PortraitFacts(listOf("影响群数" to row.label("groupCount"), "发生次数" to row.label("count"),
            "失败" to row.label("failures"), "本次恢复" to row.label("recoveries"), "未知" to row.label("unknown")))
        HorizontalDivider()
        Fact("首次", localTime(row.getLong("firstAt")))
        Fact("最近", localTime(row.getLong("lastAt")))
        (row.opt("resolvedAt") as? Number)?.let { Fact("服务恢复", localTime(it.toLong())) }
    }
}

/** 恢复时间与影响统计放在同一栏，保持因果关系可读。 */
@Composable
private fun IncidentEvidence(row: JSONObject) {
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
        (row.opt("resolvedAt") as? Number)?.let { Fact("服务恢复", localTime(it.toLong())) }
    }
}

/** 知悉、查看消息和设置跳转沿用当前异常的权限与编号。 */
@Composable
private fun IncidentActions(model: BoardModel, data: JSONObject, row: JSONObject) {
    val id = row.getString("id")
    val enabled = model.online && !model.busy
    val known=row.getBoolean("known")
    Button({model.incidentPage(1,true)},enabled=enabled && !known){Text(if(known) "已知悉" else "标记知悉 · 所有设备")}
    val related=mapOf("incident" to id,"range" to "all")
    OutlinedButton({model.search(Query(filters=related))},enabled=enabled && row.optInt("traceCount", -1) != 0){
        Text("查看关联消息 · "+row.label("traceCount"))
    }
    val destination: (() -> Unit)? = when (row.optString("destination")) {
        "resource" -> { { model.navigate(Page.Resources) } }
        "control" -> { { model.navigate(Page.Control) } }
        "ai-model-api" -> { { model.openTool(Tool.Models) } }
        "settings" -> { { model.openTool(Tool.Security) } }
        else -> null
    }
    if (destination != null) TextButton(destination, enabled = enabled) { Text("前往对应设置") }
    data.rows("items").forEach { group ->
        MenuRow(Icons.Outlined.Person,group.getString("name"),group.label("count")+" 次") {
            model.search(Query(filters=related+("channelId" to group.getString("id"))))
        }
    }
    Pager(data,enabled) { model.incidentPage(it) }
}
