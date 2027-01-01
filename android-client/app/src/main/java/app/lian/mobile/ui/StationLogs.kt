package app.lian.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.lian.mobile.BoardModel
import app.lian.mobile.Page
import app.lian.mobile.data.Section
import app.lian.mobile.data.Step
import app.lian.mobile.data.TracePage
import app.lian.mobile.data.rows

// --- 消息时间线 --- //

/** 时间轴随每个节点的实际文字高度延伸，长任务号不会压住下一条记录。 */
@Composable
private fun StationTraceStep(step: Step, last: Boolean, technical: Boolean) {
    val muted = MaterialTheme.colorScheme.outline
    Row(Modifier.fillMaxWidth().drawBehind {
        if (!last) {
            val x = 6.dp.toPx()
            drawLine(muted.copy(alpha = .6f), Offset(x, 13.dp.toPx()),
                Offset(x, size.height + 4.dp.toPx()), 1.dp.toPx())
        }
    }, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.padding(start = 2.dp, top = 6.dp).size(8.dp).rotate(45f)
            .background(if (last) amber else muted))
        Column(Modifier.weight(1f).padding(bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(step.title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleSmall)
            Hint("${localTime(step.at)} · ${step.detail}")
            if (technical) Text(step.code, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
            if (step.task.isNotBlank()) Text("关联任务 · ${step.task}", style = MaterialTheme.typography.bodySmall)
        }
    }
}

/** 选中记录后只替换详情区；复制仍请求服务端产出单条脱敏文本。 */
@Composable
private fun StationTimeline(model: BoardModel) {
    val line = model.selected ?: return
    val context = LocalContext.current
    var technical by remember(line.id) { mutableStateOf(false) }
    Panel {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(line.channel, Modifier.weight(1f), fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.titleMedium)
            Text(line.status, Modifier.widthIn(max = 122.dp), color = amber, fontWeight = FontWeight.SemiBold,
                style = MaterialTheme.typography.labelLarge)
        }
        Hint("${localTime(line.time)} · ${line.reason}")
        HorizontalDivider()
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            Heading("处理时间线")
            Spacer(Modifier.weight(1f))
            TextButton({ technical = !technical }, contentPadding = PaddingValues(horizontal = 5.dp)) {
                Text(if (technical) "收起技术详情" else "技术详情")
            }
        }
        if (technical) Text(line.id, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
        val steps = model.steps
        if (steps.isEmpty()) Hint(if (model.busy) "正在读取处理记录…" else "暂无可显示的处理记录")
        Column {
            steps.forEachIndexed { index, step -> StationTraceStep(step, index == steps.lastIndex, technical) }
        }
        Button({ model.copyTrace { copyText(context, it) } }, enabled = model.online && !model.busy,
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp), shape = boardShape(4.dp)) {
            Text("复制单条脱敏记录")
        }
        Hint("普通跳过保留 24 小时，其他明细最长 3 天，容量触顶可能提前清理。")
    }
}

// --- 查询结果与分栏 --- //

/** 列表优先展示频道、状态与时间，详情区负责完整原因和处理证据。 */
@Composable
private fun StationResults(model: BoardModel, results: TracePage, activity: Int, selectActivity: (Int) -> Unit) {
    val query = model.query
    val data = results.result
    val selectedId = model.selected?.id?.takeIf { model.page == Page.Detail }
    val enabled = model.online && !model.busy
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically) {
        Heading("${query.section.label} · ${data.getInt("total")} 条")
        Hint(data.getString("timeZone"))
    }
    if (data.getBoolean("incomplete")) Text("部分证据缺失，请结合原始日志核对",
        style = MaterialTheme.typography.bodySmall, color = amber)
    if (query.section == Section.Messages) TraceContext(query)
    if (data.getInt("total") == 0) {
        Panel {
            Heading("当前条件下暂无记录")
            Hint("请核对时间、参与设置和保留范围。")
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        when (query.section) {
            Section.Messages -> results.lines.forEach { line ->
                StationRecordRow(line.channel, localTime(line.time), line.id == selectedId, enabled, line.status) {
                    model.openTrace(line)
                }
            }
            Section.Activity -> data.rows("items").forEachIndexed { index, item ->
                StationRecordRow(item.getString("title"), localTime(item.getLong("at")),
                    index == activity, enabled) { selectActivity(index) }
            }
            Section.Incidents -> data.rows("items").forEach { row -> IncidentRow(model, row) }
            Section.Raw -> Unit
        }
    }
    // 详情下要先回到当前筛选列表，避免翻页时把旧时间线重新压入返回栈。
    if (model.page == Page.Detail) {
        TextButton(model::back, enabled = enabled) { Text("返回筛选与翻页") }
    } else {
        Pager(data, enabled) { page ->
            model.search(query.copy(page = page, snapshot = data.getJSONObject("window").getLong("snapshot")))
        }
    }
}

/** 追踪、动态、异常按各自的详情结构分配右栏，原始日志给等宽正文更大的阅读区。 */
@Composable
internal fun StationLogs(model: BoardModel) {
    val query = model.query
    val result = model.traces
    if (result == null) {
        StationScroll {
            if (model.online && !model.busy) Button(model::refresh) { Text("读取记录") }
            else if (model.busy) Hint("正在读取记录…")
        }
        return
    }
    if (query.section == Section.Raw) {
        StationColumns(.32f, left = {
            Panel {
                Heading("原始日志")
                RawControls(model, result.result)
            }
            Filters(model)
        }, right = {
            if (result.result.optJSONObject("config") != null) Panel { RawContent(result.result) }
        })
        return
    }
    val detail = model.page == Page.Detail
    var activity by remember(result) { mutableIntStateOf(0) }
    // 草稿只留在查询级内存中。翻阅详情时沿用输入，切换查询或失联后销毁。
    val draft = remember(query) { mutableStateOf(query.filters) }
    // 回到同一查询时保持滚动位置；真正换栏目或翻页后再回到第一行。
    key(query) {
        StationColumns(.45f, detailKey = if (detail) model.selected?.id else activity, narrowDetail = detail, left = {
            StationResults(model, result, activity) { activity = it }
        }, right = {
            when {
                detail -> StationTimeline(model)
                query.section == Section.Messages -> Filters(model, initiallyOpen = true, draft = draft)
                query.section == Section.Incidents -> {
                    Filters(model, draft = draft)
                    IncidentTrend(result.result)
                }
                query.section == Section.Activity -> {
                    Filters(model, draft = draft)
                    result.result.rows("items").getOrNull(activity)?.let { item ->
                        Panel { Explanation(item) }
                    }
                }
            }
        })
    }
}
