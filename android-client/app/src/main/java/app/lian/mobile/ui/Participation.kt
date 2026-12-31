package app.lian.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import app.lian.mobile.BoardModel
import app.lian.mobile.data.*

// --- 操作确认和群列表 --- //

/** 确认框绑定当前编辑页，离线或离开页面即清除。 */
@Composable
private fun ConfirmSettings(message: String, cancel: () -> Unit, submit: () -> Unit) {
    AlertDialog(onDismissRequest = cancel, properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        title = { Text("确认更改") }, text = { Text(message) },
        confirmButton = { TextButton({ cancel(); submit() }) { Text("确认") } },
        dismissButton = { TextButton(cancel) { Text("取消") } })
}

/** 只添加到管理列表，不连带开启群参与。 */
@Composable
fun AddGroup(model: BoardModel, ids: List<String>) {
    var id by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(id, { id = it.trim() }, Modifier.weight(1f), singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), label = { Text("群号") })
        Button({ confirm = true }, enabled = validGroupId(id) && id !in ids && !model.busy && model.operationId.isEmpty()) {
            Text("添加群")
        }
    }
    if (id in ids) Hint("此群已在管理列表中")
    if (confirm) ConfirmSettings("添加群 $id？新群默认关闭参与。", { confirm = false }) {
        model.changeGroup(id)
        id = ""
    }
}

// --- 单群详情 --- //

/** 输入框使用百分数，保留未填写与显式 0% 的差别。 */
@Composable
private fun Probability(label: String, value: String, inherited: String, update: (String) -> Unit) {
    OutlinedTextField(value, update, Modifier.fillMaxWidth(), singleLine = true,
        label = { Text(label) }, placeholder = { Text("默认 $inherited%") },
        isError = !validPercent(value), suffix = { Text("%") },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
}

/** 编辑当前群的完整草稿，切换总开关不清空已有配置。 */
@Composable
private fun GroupOptions(draft: GroupDraft, profile: GroupProfile, change: (GroupDraft) -> Unit) {
    Panel {
        Heading("群号 · " + draft.id)
        OutlinedTextField(draft.name, { change(draft.copy(name = it)) }, Modifier.fillMaxWidth(),
            singleLine = true, isError = draft.name.trim().length > 128, label = { Text("群名称（本地备注）") })
        Hint("只修改控制台备注。关闭总开关后，本群停止参与，以下设置仍保留。")
        GroupOption.entries.forEach { option ->
            val on = draft.flags.getValue(option)
            Row(Modifier.fillMaxWidth().toggleable(on, role = Role.Switch) {
                change(draft.copy(flags = draft.flags + (option to it)))
            }.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(option.title, Modifier.weight(1f))
                Switch(on, onCheckedChange = null)
            }
        }
    }
    Panel {
        Heading("人格与回复概率")
        var expanded by remember { mutableStateOf(false) }
        Box {
            OutlinedButton({ expanded = true }, Modifier.fillMaxWidth()) {
                Text("群人格 · " + draft.persona.ifEmpty { "使用默认人格" })
            }
            DropdownMenu(expanded, { expanded = false }) {
                (listOf("") + profile.personas).forEach { name ->
                    DropdownMenuItem(text = { Text(name.ifEmpty { "使用默认人格" }) }, onClick = {
                        change(draft.copy(persona = name))
                        expanded = false
                    })
                }
            }
        }
        if (draft.persona.isNotEmpty() && draft.persona !in profile.personas) Hint("原人格已不存在，请重新选择。")
        if (draft.flags.getValue(GroupOption.Abusive)) Hint("嘴臭人格优先，关闭后恢复所选群人格。")
        Probability("主动回复基础概率", draft.randomPercent, profile.randomDefault) { change(draft.copy(randomPercent = it)) }
        Probability("随机语音概率", draft.voicePercent, profile.voiceDefault) { change(draft.copy(voicePercent = it)) }
        Hint("填 0 至 100，留空继承系统默认。随机语音概率仅在触发回复后生效。")
    }
}

/** 只为成功加载的群显示可保存表单，删除独立确认。 */
@Composable
fun GroupDetail(model: BoardModel) {
    val profile = model.groupDetail
    if (profile == null) {
        if (model.online && !model.busy) TextButton(model::refresh) { Text("重试加载群设置") }
        return
    }
    var draft by remember(profile) { mutableStateOf(profile.saved) }
    var removing by remember { mutableStateOf<Boolean?>(null) }
    GroupOptions(draft, profile) { draft = it }
    val valid = draft.name.trim().length <= 128 && validPercent(draft.randomPercent) && validPercent(draft.voicePercent) &&
        (draft.persona.isEmpty() || draft.persona in profile.personas)
    Button({ removing = false }, Modifier.fillMaxWidth(), enabled = valid && !model.busy && draft != profile.saved) {
        Text("保存群设置")
    }
    OutlinedButton({ removing = true }, Modifier.fillMaxWidth(), enabled = !model.busy) {
        Text("移出管理列表", color = MaterialTheme.colorScheme.error)
    }
    removing?.let { remove ->
        val target = draft.name.ifBlank { "群聊" } + " · " + draft.id
        val message = if (remove) "移除 $target 并停止参与？群备注和嘴臭开关会被移除，其他功能配置保留。"
            else "保存 $target 的设置？本群参与将" + if (draft.flags.getValue(GroupOption.Enabled)) "开启。" else "关闭。"
        ConfirmSettings(message, { removing = null }) {
            model.changeGroup(draft.id, if (remove) null else draft, remove)
        }
    }
}

// --- 私聊权限 --- //

/** 私聊总开关与按 QQ 号授予的提取权限独立管理。 */
@Composable
fun PrivateDetail(model: BoardModel) {
    Receipt(model)
    val state = model.controls ?: return
    val enabled = state.getJSONObject("policy").getBoolean("privateEnabled")
    val active = model.online && !model.busy && model.operationId.isEmpty()
    Panel {
        Heading("全局私聊")
        Hint("关闭后不响应私聊，也不向私聊发送任务结果或通知。重新开启不会清空名单。")
        val action = if (enabled) "关闭私聊" else "开启私聊"
        FilledTonalButton({ model.requestControl("private", action, !enabled) }, enabled = active) { Text(action) }
    }
    Heading("私聊提取 JM")
    Hint("只有名单中的 QQ 号可以在私聊里提取 PDF。需要同时开启全局私聊。")
    val accounts = model.privateAccounts
    if (accounts == null) {
        if (active) TextButton(model::refresh) { Text("重试加载名单") }
        return
    }
    var id by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf<String?>(null) }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(id, { id = it.trim() }, Modifier.weight(1f), singleLine = true, label = { Text("QQ 号") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
        Button({ selected = id }, enabled = active && validAccount(id) && id !in accounts && accounts.size < 200) { Text("添加账号") }
    }
    if (accounts.size >= 200) Hint("名单已满（200 个账号）")
    if (accounts.isEmpty()) Hint("暂无允许的账号")
    accounts.forEach { account ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(account, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
            OutlinedButton({ selected = account }, enabled = active) { Text("移除") }
        }
    }
    selected?.let { account ->
        val remove = account in accounts
        ConfirmSettings((if (remove) "移除" else "授予") + " QQ $account 的私聊提取权限？", { selected = null }) {
            model.changeAccount(account, remove)
            if (!remove) id = ""
        }
    }
}
