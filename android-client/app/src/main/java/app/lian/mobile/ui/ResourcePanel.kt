package app.lian.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.lian.mobile.*
import app.lian.mobile.data.*
import androidx.compose.foundation.Canvas
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject

/** 按原时间顺序显示计数，读屏可获取每个数据点。 */
@Composable
fun Trend(values:List<Int>) {
    if(values.isEmpty()) return
    val color=MaterialTheme.colorScheme.primary
    val max=values.max().coerceAtLeast(1)
    Canvas(Modifier.fillMaxWidth().height(76.dp).semantics { contentDescription="按时间排列的计数 "+values.joinToString() }) {
        val slot=size.width/values.size
        values.forEachIndexed { index,value ->
            val h=size.height*value/max
            drawRect(if(value>0) color else color.copy(alpha=0.16f),Offset(index*slot,size.height-h.coerceAtLeast(2f)),
                Size(slot*0.74f,h.coerceAtLeast(2f)))
        }
    }
}

/** 资源只读取观测值。采样缺失或无效时不推算百分比。 */
@Composable
fun Resources(model: BoardModel) {
    val resource=model.resources
    if (resource==null) {
        if (!model.busy) Hint("暂无资源概览，请恢复连接后刷新。")
        return
    }
    if (LocalAppearance.current == Appearance.Endfield) {
        StationResources(model, resource)
        return
    }
    ResourceGauges(resource)
    MenuRow(Icons.AutoMirrored.Outlined.List,"模型用量","今日、近 7 天、14 天、30 天及全部用量") {model.navigate(Page.Usage)}
    ResourceLimits(resource)
    ResourceTasks(model, resource)
}

// --- 运行策略与关联任务 --- //

private val modeLabels = mapOf(
    "normal" to "正常", "busy" to "正在忙碌", "report_silent" to "日报生成中",
    "critical" to "资源紧张", "maintenance" to "维护中"
)
private val taskNames = mapOf(
    "agent_task" to "智能助手任务", "dashboard_agent" to "控制台智能助手任务",
    "agent_memory" to "智能助手记忆任务", "agent_memory_compaction" to "记忆整理任务",
    "conversation_summary" to "对话总结任务", "sensitive_cache_analysis" to "敏感内容缓存分析",
    "daily_report" to "日报任务", "daily_summary" to "日报预计算任务", "emotion_render" to "情绪图片生成任务",
    "media_image_analysis" to "图片分析任务", "media_image_cache" to "原图缓存任务",
    "media_file_analysis" to "文件分析任务", "media_voice_transcription" to "语音转写任务",
    "external_video_download" to "视频下载任务"
)

/** 运行模式和任务限制始终使用服务端快照，不从用量推断状态。 */
@Composable
internal fun ResourceLimits(resource: ResourceSummary) {
    val data = resource.data
    val facts = listOf(
        "服务器策略" to when (resource.mode) { "small" -> "小内存"; "large" -> "大内存"; else -> "未知" },
        "当前模式" to data.label("mode").let { modeLabels[it] ?: it },
        "等待任务" to resource.waiting.toString(),
        "后台任务" to if (data.getBoolean("background_allowed")) "允许" else "暂缓"
    )
    Panel {
        Heading("运行与限制")
        if (LocalAppearance.current == Appearance.Endfield) StationLimitFacts(facts)
        else facts.forEach { (label, value) -> Fact(label, value) }
        val reasons=data.optJSONArray("backgroundPauseReasons")
        if (reasons != null) repeat(reasons.length()) {
            Hint(when(reasons.optString(it)) {
                "maintenance" -> "维护期间暂停，关闭维护后复查"
                "resource_critical" -> "资源紧张，等待资源恢复"
                "browser_active" -> "浏览器任务占用，等待释放"
                "daily_render_active" -> "日报渲染中，完成后复查"
                else -> "限制原因待核实"
            })
        }
    }
}

/** 任务行保持下钻语义，另用受保护的滚动窗口展示可能很长的失败或重新排队原因。 */
@Composable
internal fun StationTaskRow(task: JSONObject, label: String, enabled: Boolean, open: () -> Unit) {
    val kind = task.getString("kind")
    val title = taskNames[kind] ?: kind
    val step = (task.opt("step") as? String).orEmpty()
    val error = (task.opt("error") as? String).orEmpty()
    val reason = (task.opt("requeueReason") as? String).orEmpty()
    val traceable = traceableTaskId(task.getString("id"))
    val hasDetails = step.isNotBlank() || error.isNotBlank() || reason.isNotBlank()
    var expanded by remember(task) { mutableStateOf(false) }
    val extra: (@Composable () -> Unit)? = if (!hasDetails) null else {
        {
            TextButton({ expanded = true }, enabled = enabled, contentPadding = PaddingValues(horizontal = 6.dp)) {
                Text(if (error.isNotBlank() || reason.isNotBlank()) "查看原因" else "任务详情")
            }
        }
    }
    val action = if (traceable) "查看关联消息" else "仅可查看任务详情"
    StationRecordRow(title, if (hasDetails) "$label · ${step.ifBlank { action }}" else action,
        selected = false, enabled = enabled, status = label, trailing = extra) {
        if (traceable) open() else expanded = true
    }
    if (expanded) StationDialogWindow("任务详情", { expanded = false }, secure = true, actions = {
        OutlinedButton({ expanded = false }, shape = boardShape(5.dp)) { Text("关闭") }
        if (traceable) Button({ expanded = false; open() }, enabled = enabled, shape = boardShape(5.dp)) {
            Text("查看关联消息")
        }
    }) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("$title · $label")
            if (!traceable) Hint("本条任务的编号不符合消息追踪的查询条件。")
            if (step.isNotBlank()) {
                Hint("任务步骤")
                Text(step)
            }
            if (error.isNotBlank()) {
                Hint("失败原因")
                Text(error)
            }
            if (reason.isNotBlank()) {
                Hint("重新排队原因")
                Text(reason)
            }
        }
    }
}

/** 点击任务使用原任务编号进入关联轨迹，完整保留服务端的步骤和状态。 */
@Composable
internal fun ResourceTasks(model: BoardModel, resource: ResourceSummary) {
    val station = LocalAppearance.current == Appearance.Endfield
    Heading("最近任务 · "+resource.tasks.size)
    if (resource.incompleteTasks) Hint("任务记录不完整，请刷新重试。")
    else if (resource.tasks.isEmpty()) {
        if (station) {
            val height = (LocalStationHeight.current * .29f).coerceIn(68.dp, 145.dp)
            Surface(Modifier.fillMaxWidth(), shape = boardShape(8.dp)) {
                Column(Modifier.heightIn(min = height).padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically)) {
                    Icon(Icons.AutoMirrored.Outlined.List, null, tint = MaterialTheme.colorScheme.outline,
                        modifier = Modifier.size(28.dp))
                    Hint("近期没有任务记录")
                }
            }
        } else Hint("近期没有任务记录")
    }
    val labels=mapOf("pending" to "等待","claiming" to "领取中","running" to "执行中","deferred" to "暂缓",
        "completed" to "完成","done" to "完成","failed" to "失败","cancelled" to "取消","expired" to "过期")
    resource.tasks.forEach { task ->
        val status = task.getString("status")
        val label = labels[status] ?: status
        val kind = task.getString("kind")
        val step = task.label("step", "查看关联消息").ifBlank { "查看关联消息" }
        val open = {
            model.search(Query(filters = mapOf("range" to "all", "taskId" to task.getString("id"), "all" to "1")))
        }
        if (station) StationTaskRow(task, label, model.online && !model.busy, open)
        else if (traceableTaskId(task.getString("id"))) MenuRow(Icons.Outlined.Info, kind, "$label · $step", open)
        else Panel {
            Heading(kind)
            Hint("$label · 本条任务的编号不符合消息追踪的查询条件。")
        }
    }
}
