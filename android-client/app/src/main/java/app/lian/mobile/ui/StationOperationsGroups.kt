package app.lian.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.lian.mobile.BoardModel
import app.lian.mobile.Page
import app.lian.mobile.data.GroupDraft
import app.lian.mobile.data.GroupOption
import app.lian.mobile.data.GroupProfile
import org.json.JSONObject

// --- 群列表与参与状态 --- //

/** 列表只展示服务端存档；点行编辑，独立的参与开关仍按原命令复核。 */
@Composable
private fun StationGroupDirectory(
    model: BoardModel,
    policy: JSONObject,
    names: JSONObject,
    ids: List<String>,
    selected: String?,
    onSelect: (String) -> Unit
) {
    val groupStates = policy.getJSONObject("groups")
    val active = model.online && !model.busy && model.operationId.isEmpty()
    val count = ids.count { groupStates.optBoolean(it) }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween) {
        Heading("群聊参与 · ${ids.size}")
        Hint("已开启 $count")
    }
    if (ids.isEmpty()) Panel { Hint("暂无已配置的群聊。添加群后可设置参与方式。") }
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        ids.forEach { id ->
            val name = names.optString(id).ifBlank { "群聊" }
            val on = groupStates.optBoolean(id)
            val quickAction: @Composable () -> Unit = {
                // 选择群后保持右端槽位的宽高，避免整列行高改变造成长列表跳动。
                Box(Modifier.widthIn(min = 68.dp).minimumInteractiveComponentSize(),
                    contentAlignment = Alignment.Center) {
                    if (model.page == Page.Groups && groupStates.has(id)) {
                        TextButton({
                            model.requestControl("group", (if (on) "关闭 " else "开启 ") + "$name · $id", !on, id)
                        }, enabled = active, contentPadding = PaddingValues(horizontal = 6.dp)) {
                            Text(if (on) "关闭参与" else "开启参与", style = MaterialTheme.typography.labelMedium)
                        }
                    } else {
                        Text(if (on) "已开启" else "未参与", style = MaterialTheme.typography.labelMedium,
                            color = if (selected == id) Color(0xFF252B2C) else MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            StationRecordRow(name, id, selected == id, active, trailing = quickAction) { onSelect(id) }
        }
    }
}

// --- 单群配置与草稿保护 --- //

/** 小窗或大字号改为单列，标签与开关始终共用一整行触控区。 */
@Composable
private fun StationFlags(draft: GroupDraft, saved: GroupDraft, enabled: Boolean, change: (GroupDraft) -> Unit) {
    val scale = LocalDensity.current.fontScale
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val columns = if (maxWidth >= 328.dp * scale) 2 else 1
        Column {
            GroupOption.entries.chunked(columns).forEach { options ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    options.forEach { option ->
                        val on = draft.flags.getValue(option)
                        Row(Modifier.weight(1f)
                            .toggleable(on, enabled = enabled, role = Role.Switch) {
                                change(draft.copy(flags = draft.flags + (option to it)))
                            }
                            .minimumInteractiveComponentSize(),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text(option.title, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                            if (on != saved.flags.getValue(option)) {
                                Box(Modifier.size(6.dp).rotate(45f).background(amber))
                            }
                            Switch(on, onCheckedChange = null, enabled = enabled)
                        }
                    }
                }
            }
        }
    }
}

/** 选中群的标题、备注和功能页签共用一份草稿，切换页签不会清空修改。 */
@Composable
private fun StationGroupEditor(
    model: BoardModel,
    profile: GroupProfile,
    draft: GroupDraft,
    change: (GroupDraft) -> Unit
) {
    var tab by remember { mutableIntStateOf(0) }
    var editName by remember { mutableStateOf(false) }
    val enabled = model.online && !model.busy && model.operationId.isEmpty()
    val problem = draft.editProblem(profile)
    Panel {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(draft.name.ifBlank { "群聊" }, fontWeight = FontWeight.Bold,
                    style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Hint("群号 · ${draft.id}")
            }
            if (draft != profile.saved) Text("未保存", color = amber, style = MaterialTheme.typography.labelMedium)
            IconButton({ editName = !editName }, enabled = enabled) { Icon(Icons.Outlined.Edit, "修改群备注") }
        }
        if (editName) {
            OutlinedTextField(draft.name, { change(draft.copy(name = it)) }, Modifier.fillMaxWidth(),
                singleLine = true, enabled = enabled, isError = draft.name.trim().length > 128,
                label = { Text("群名称（本地备注）") })
            Hint("群备注只在控制台中显示。")
        }
        StationOpsTabs(listOf("功能开关", "人格与回复概率"), tab, enabled = enabled) { tab = it }
        if (problem != null) {
            val nameProblem = draft.name.trim().length > 128
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(problem, Modifier.weight(1f), color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall)
                if (if (nameProblem) !editName else tab == 0) {
                    TextButton({ if (nameProblem) editName = true else tab = 1 }, enabled = enabled) { Text("去修正") }
                }
            }
        }
        if (tab == 0) {
            StationFlags(draft, profile.saved, enabled, change)
            if (!draft.flags.getValue(GroupOption.Enabled)) Hint("总开关已关闭，本群暂停参与，其他配置保留。")
        } else {
            GroupPersonality(draft, profile, enabled, change)
        }
        HorizontalDivider()
        GroupCommit(model, profile, draft)
    }
}

/** 同一个列表承载进入详情前后的滚动位置。离开脏草稿前确认，不把管理数据写入保存状态。 */
@Composable
internal fun StationGroups(model: BoardModel) {
    val state = model.controls
    if (state == null) {
        StationScroll {
            Receipt(model)
            if (model.online && !model.busy) {
                // 配置冲突会清除控制快照，详情刷新只读单群，须先返回列表重新获取控制快照。
                if (model.page == Page.GroupDetail) OutlinedButton(model::back) { Text("返回并刷新群列表") }
                else OutlinedButton(model::refresh) { Text("重新加载群设置") }
            }
        }
        return
    }
    val policy = state.getJSONObject("policy")
    val ids = remember(state) { managedGroupIds(policy) }
    val editing = model.page == Page.GroupDetail
    val profile = model.groupDetail?.takeIf { editing && model.online }
    val currentId = profile?.saved?.id
    var baseline by remember(currentId) { mutableStateOf(profile?.saved) }
    var working by remember(currentId) { mutableStateOf(profile?.saved) }
    var leaving by remember(currentId) { mutableStateOf<String?>(null) }
    val dirty = baseline != working
    // 前台刷新时如果服务端已变更，不能把新版本误当成旧草稿的基准直接覆盖。
    LaunchedEffect(profile) {
        if (!dirty) {
            baseline = profile?.saved
            working = profile?.saved
        }
    }
    BackHandler(enabled = dirty && model.online && !model.busy) { leaving = "" }
    StationColumns(.36f, detailKey = currentId ?: model.page, narrowDetail = editing, left = {
        StationGroupDirectory(model, policy, state.getJSONObject("groups"), ids, currentId) { id ->
            if (id != currentId) {
                if (dirty) leaving = id else model.editGroup(id)
            }
        }
    }, right = {
        val draft = working
        when {
            !editing -> {
                Panel {
                    Heading("添加群聊")
                    AddGroup(model, ids)
                    Hint("新群默认关闭参与，点群名可编辑功能、人格和回复概率。")
                }
                PrivateSwitch(model, showDetail = true)
                Receipt(model)
            }
            profile == null || draft == null -> {
                if (model.busy) Hint("正在读取群设置…")
                else if (model.online) OutlinedButton(model::refresh) { Text("重试加载群设置") }
            }
            baseline != profile.saved -> Panel {
                Heading("群设置已变更")
                Hint("服务端已有更新。请重新载入后编辑，未保存的本地改动将丢弃。")
                OutlinedButton({ baseline = profile.saved; working = profile.saved }) { Text("载入最新设置") }
            }
            else -> StationGroupEditor(model, profile, draft) {
                if (model.online && !model.busy && model.operationId.isEmpty()) working = it
            }
        }
    })
    leaving?.let { target ->
        StationConfirmDialog("放弃未保存的修改？", "当前群的改动尚未保存，离开会丢弃这些修改。",
            onDismiss = { leaving = null }, onConfirm = {
                leaving = null
                if (target.isEmpty()) model.back() else model.editGroup(target)
            })
    }
}
