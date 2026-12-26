package app.lian.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.lian.mobile.*
import app.lian.mobile.data.*
import androidx.compose.foundation.Canvas
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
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
    ResourceGauges(resource)
    MenuRow(Icons.AutoMirrored.Outlined.List,"模型用量","今日、近 7 天、14 天、30 天及全部用量") {model.navigate(Page.Usage)}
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
