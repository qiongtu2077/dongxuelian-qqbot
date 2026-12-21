package app.lian.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.lian.mobile.*
import app.lian.mobile.data.*
import org.json.JSONObject
import androidx.compose.foundation.Canvas
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics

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
    val data=resource.data
    Panel(MaterialTheme.colorScheme.primaryContainer) {
        Heading("主机资源")
        val cpu=data.optJSONObject("cpu")
        Fact("处理器",if(cpu==null || cpu.isNull("percent")) "等待采样" else cpu.label("percent")+"%")
        if(resource.total!=null && resource.total>0 && resource.available!=null && resource.available in 0..resource.total) {
            val used=1f-resource.available.toFloat()/resource.total
            Fact("已用内存",(used*100).toInt().toString()+"%")
            LinearProgressIndicator({used},Modifier.fillMaxWidth())
            Fact("可用内存","${resource.available} / ${resource.total} MB")
        } else Fact("内存","暂无可靠采样")
        val disk=data.optJSONObject("disk")?.optJSONObject("filesystem")
        Fact("已用磁盘",if(disk==null || disk.isNull("usedPercent")) "暂无采样" else disk.label("usedPercent")+"%")
        if (disk!=null && !disk.isNull("availableMb")) Fact("可用空间",disk.label("availableMb")+" MB")
    }
    MenuRow(Icons.AutoMirrored.Outlined.List,"模型用量","原生 · 按模型、业务和日期查看") {model.navigate(Page.Usage)}
    Panel {
        Heading("运行与限制")
        Fact("服务器策略",when(resource.mode) {"small"->"小内存"; "large"->"大内存"; else->"未知"})
        Fact("当前模式",data.label("mode"))
        Fact("等待任务",resource.waiting.toString())
        Fact("后台任务",if(data.getBoolean("background_allowed")) "允许" else "暂缓")
        val reasons=data.getJSONArray("backgroundPauseReasons")
        repeat(reasons.length()) {
            Hint(when(reasons.getString(it)) {
                "maintenance" -> "维护期间暂停，关闭维护后复查"
                "resource_critical" -> "资源紧张，等待资源恢复"
                "browser_active" -> "浏览器任务占用，等待释放"
                "daily_render_active" -> "日报渲染中，完成后复查"
                else -> "限制原因待核实"
            })
        }
        TextButton(model::refresh,enabled=model.online && !model.busy) {Text("检查恢复情况")}
    }
    Heading("最近任务 · "+resource.tasks.size)
    if(resource.tasks.isEmpty()) Hint("近期没有任务记录")
    val labels=mapOf("pending" to "等待","claiming" to "领取中","running" to "执行中","deferred" to "暂缓",
        "completed" to "完成","done" to "完成","failed" to "失败","cancelled" to "取消","expired" to "过期")
    resource.tasks.forEach { task ->
        val status=task.getString("status")
        MenuRow(Icons.Outlined.Info,task.getString("kind"),(labels[status] ?: status)+" · "+task.label("step","查看关联消息")) {
            model.search(Query(filters=mapOf("range" to "all","taskId" to task.getString("id"),"all" to "1")))
        }
    }
}

// --- 可信用量与业务归属 --- //

/** 统计仅使用原始能力日账，历史缺失维度单独说明。 */
@Composable
fun Usage(model:BoardModel) {
    val labels=mapOf("text" to "文字","vision" to "识图","voice-asr" to "听写","voice-tts" to "语音")
    Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(8.dp)) {
        labels.forEach { (key,title) ->
            FilterChip(model.capability==key,{model.selectUsage(key)},{Text(title)},enabled=!model.busy)
        }
    }
    val data=model.usage ?: return
    val total=data.getJSONObject("summary")
    val dates=data.getJSONObject("range")
    val days=data.rows("days").takeLast(14)
    Panel {
        Heading("调用与消耗")
        Hint(dates.label("startDate")+" 至 "+dates.label("endDate")+" · "+dates.label("timeZone"))
        Fact("请求数",total.label("requests"))
        Fact("已知 Token",if (data.getBoolean("readable")) total.label("total") else "无可读数据")
        Fact("不可读请求",total.label("unreadableRequests"))
        Hint("未提供可信单价，不估算费用。")
        if (days.isNotEmpty()) {
            Trend(days.map { it.getInt("requests") })
            Hint("最近有记录的 "+days.size+" 天 · 调用次数")
            days.takeLast(5).forEach { Fact(it.label("date").takeLast(5),it.label("requests")+" 次 · "+it.label("total")+" Token") }
        }
    }
    val purposes=mapOf("chat" to "聊天","vision" to "识图","topic_switch" to "话题判断",
        "identity_judge" to "身份判定","retaliation_score" to "反击评分")
    for ((key,title) in mapOf("models" to "按模型","purposes" to "按业务")) {
        Heading(title)
        if(!data.has(key)) {Hint("此版本缺少该维度");continue}
        val rows=data.rows(key)
        val missing=total.getLong("requests")-rows.sumOf { it.getLong("requests") }
        if (missing>0) Hint("$missing 次请求缺少归属，未推测分类")
        if (rows.isEmpty()) Hint("暂无已归类数据")
        rows.sortedByDescending { it.getLong("requests") }.forEach { row ->
            Panel {
                val name=row.getString("key")
                Text(if(key=="purposes") purposes[name] ?: name else name,fontWeight=FontWeight.Bold)
                Fact("请求",row.label("requests"))
                Fact("Token",if (row.getInt("readableRequests")==0) "不可读" else row.label("total"))
                Fact("不可读",row.label("unreadableRequests"))
            }
        }
    }
}
