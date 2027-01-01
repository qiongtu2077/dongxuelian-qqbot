package app.lian.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.lian.mobile.BoardModel
import app.lian.mobile.data.Query
import app.lian.mobile.data.Section
import app.lian.mobile.data.Step
import app.lian.mobile.data.TraceLine
import app.lian.mobile.data.label
import org.json.JSONObject

// --- 固定栏目与追踪列表 --- //

/** 四个栏目同屏等分，选择态由底色和字重标示，切换时复用服务端的查询范围。 */
@Composable
internal fun PortraitLogSections(model: BoardModel) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)
        .clip(boardShape(17.dp)).background(colors.surfaceVariant).padding(4.dp).selectableGroup()) {
        Section.entries.forEach { section ->
            val chosen = model.query.section == section
            Box(Modifier.weight(1f).clip(boardShape(13.dp))
                .background(if (chosen) colors.surface else colors.surfaceVariant)
                .selectable(chosen, enabled = model.online && !model.busy, role = Role.Tab) {
                    val initial = if (section == Section.Messages) mapOf("range" to "today") else emptyMap()
                    model.search(Query(section, initial))
                }.heightIn(min = 48.dp).padding(horizontal = 3.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center) {
                Text(section.label, style = MaterialTheme.typography.labelLarge,
                    fontWeight = if (chosen) FontWeight.Bold else FontWeight.Medium,
                    color = if (chosen) colors.primary else colors.onSurfaceVariant)
            }
        }
    }
}

/** 保留频道、状态、原因与本机时间。记录整行可点，长群名和原因均可完整换行。 */
@Composable
internal fun PortraitTraceList(model: BoardModel, lines: List<TraceLine>) {
    if (lines.isEmpty()) return
    Surface(shape = boardShape(21.dp), modifier = Modifier.fillMaxWidth()) {
        Column {
            lines.forEachIndexed { index, line ->
                if (index > 0) HorizontalDivider(Modifier.padding(horizontal = 15.dp),
                    color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = .60f))
                Column(Modifier.fillMaxWidth().clickable(enabled = model.online && !model.busy, role = Role.Button) {
                    model.openTrace(line)
                }.padding(horizontal = 15.dp, vertical = 13.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    PortraitActionLine(228.dp, content = { modifier ->
                        Text(line.channel, modifier, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    }, action = { modifier -> Box(modifier) { PortraitState(line.status) } })
                    Text(line.reason, style = MaterialTheme.typography.bodyMedium)
                    Text(localTime(line.time), style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

// --- 动态说明与处理时间线 --- //

/** 动态先显示时间和结论，展开后在原位置阅读原因、影响和建议。 */
@Composable
internal fun PortraitActivity(item: JSONObject) {
    var expanded by remember(item) { mutableStateOf(false) }
    Surface(shape = boardShape(19.dp), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().clickable(role = Role.Button) { expanded = !expanded }.padding(15.dp),
            verticalArrangement = Arrangement.spacedBy(7.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) { Heading(item.getString("title")) }
                Icon(if (expanded) Icons.Outlined.KeyboardArrowUp else Icons.Outlined.KeyboardArrowDown,
                    if (expanded) "收起说明" else "展开说明", tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Hint(localTime(item.getLong("at")))
            if (expanded) {
                HorizontalDivider()
                for ((key, label) in listOf("reason" to "原因", "impact" to "影响", "action" to "建议")) {
                    Text(label, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
                    Text(item.label(key, "暂无说明"), style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
    }
}

/** 时间轴按步骤真实高度延长，技术字段和任务编号按需显示且允许折行。 */
@Composable
internal fun PortraitTraceStep(step: Step, index: Int, last: Boolean, technical: Boolean) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().drawBehind {
        if (!last) {
            val x = 14.dp.toPx()
            drawLine(colors.outlineVariant, Offset(x, 24.dp.toPx()), Offset(x, size.height), 1.5.dp.toPx())
        }
    }, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.width(28.dp).heightIn(min = 28.dp).background(colors.primaryContainer, CircleShape),
            contentAlignment = Alignment.Center) {
            Text((index + 1).toString(), style = MaterialTheme.typography.labelMedium, color = colors.onPrimaryContainer)
        }
        Column(Modifier.weight(1f).padding(bottom = if (last) 0.dp else 18.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(step.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            Text(localTime(step.at), style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            if (step.detail.isNotBlank()) Text(step.detail, style = MaterialTheme.typography.bodyMedium)
            if (technical) Text(step.code, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
            if (step.task.isNotBlank()) Text("关联任务 · ${step.task}", style = MaterialTheme.typography.bodyMedium)
        }
    }
}
