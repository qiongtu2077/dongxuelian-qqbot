package app.lian.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import app.lian.mobile.Appearance
import app.lian.mobile.BoardModel
import app.lian.mobile.Page
import app.lian.mobile.data.*

// --- 操作确认和群列表 --- //

/** 确认框绑定当前编辑页，离线或离开页面即清除。 */
@Composable
internal fun ConfirmSettings(message: String, cancel: () -> Unit, submit: () -> Unit) {
    if (LocalAppearance.current == Appearance.Endfield) {
        StationConfirmDialog("确认更改", message, cancel) { cancel(); submit() }
        return
    }
    AlertDialog(onDismissRequest = cancel, properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        title = { Text("确认更改") }, text = { Text(message, Modifier.verticalScroll(rememberScrollState())) },
        confirmButton = { TextButton({ cancel(); submit() }) { Text("确认") } },
        dismissButton = { TextButton(cancel) { Text("取消") } })
}

/** 只添加到管理列表，不连带开启群参与。 */
@Composable
fun AddGroup(model: BoardModel, ids: List<String>) {
    var id by remember { mutableStateOf("") }
    var confirm by remember(ids) { mutableStateOf(false) }
    val active = model.online && !model.busy && model.operationId.isEmpty()
    val input: @Composable (Modifier) -> Unit = { modifier ->
        OutlinedTextField(id, { id = it.trim() }, modifier, singleLine = true, enabled = active,
            isError = id.isNotBlank() && !validGroupId(id),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), label = { Text("群号") })
    }
    val add: @Composable (Modifier) -> Unit = { modifier ->
        Button({ confirm = true }, modifier, enabled = validGroupId(id) && id !in ids && active) { Text("添加群") }
    }
    if (LocalAppearance.current == Appearance.Endfield) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            input(Modifier.weight(1f))
            add(Modifier)
        }
    } else {
        PortraitActionLine(238.dp, input, add)
    }
    if (id in ids) Hint("此群已在管理列表中")
    else if (id.isNotBlank() && !validGroupId(id)) Hint("群号应为 1 至 20 位数字，首位不能为零。")
    if (confirm && active) ConfirmSettings("添加群 $id？新群默认关闭参与。", { confirm = false }) {
        model.changeGroup(id)
        id = ""
    }
}

// --- 单群详情 --- //

/** 输入框使用百分数，保留未填写与显式 0% 的差别。 */
@Composable
private fun Probability(label: String, value: String, inherited: String, enabled: Boolean, update: (String) -> Unit) {
    OutlinedTextField(value, update, Modifier.fillMaxWidth(), singleLine = true,
        label = { Text(label) }, placeholder = { Text("默认 $inherited%") },
        isError = !validPercent(value), suffix = { Text("%") }, enabled = enabled,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
}

/** 点按整行切换单项；中等宽度可双列，窄屏和大字时回落为完整单列。 */
@Composable
private fun PortraitGroupFlags(
    options: List<GroupOption>,
    draft: GroupDraft,
    enabled: Boolean,
    change: (GroupDraft) -> Unit
) {
    val fontScale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val columns = if (options.size > 1 && maxWidth >= 370.dp * fontScale) 2 else 1
        Column {
            options.chunked(columns).forEachIndexed { index, row ->
                if (index != 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = .55f))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                    row.forEach { option ->
                        val on = draft.flags.getValue(option)
                        Row(Modifier.weight(1f).toggleable(on, enabled = enabled, role = Role.Switch) {
                            change(draft.copy(flags = draft.flags + (option to it)))
                        }.heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(option.title, Modifier.weight(1f), fontWeight = FontWeight.Medium)
                            Switch(on, onCheckedChange = null, enabled = enabled)
                        }
                    }
                }
            }
        }
    }
}

/** 参与总开关和备注在首屏，按回复、人格与限制组织功能，所有配置使用同一份草稿。 */
@Composable
internal fun GroupOptions(draft: GroupDraft, profile: GroupProfile, enabled: Boolean, change: (GroupDraft) -> Unit) {
    Panel {
        Heading("群号 · " + draft.id)
        PortraitGroupFlags(listOf(GroupOption.Enabled), draft, enabled, change)
        val participate = draft.flags.getValue(GroupOption.Enabled)
        Hint(when {
            participate != profile.saved.flags.getValue(GroupOption.Enabled) ->
                if (participate) "保存后将开启本群参与。" else "保存后将暂停本群参与，其他配置保留。"
            participate -> "本群已开启参与。关闭后仍保留功能配置。"
            else -> "本群暂停参与，其他配置保留。"
        })
        OutlinedTextField(draft.name, { change(draft.copy(name = it)) }, Modifier.fillMaxWidth(),
            singleLine = true, enabled = enabled, isError = draft.name.trim().length > 128,
            label = { Text("群名称（本地备注）") })
    }
    Panel {
        Heading("消息与互动")
        PortraitGroupFlags(listOf(GroupOption.Random, GroupOption.Repeat, GroupOption.Video, GroupOption.Collection),
            draft, enabled, change)
    }
    Panel {
        Heading("人格与回复概率")
        PortraitGroupFlags(listOf(GroupOption.Abusive), draft, enabled, change)
        GroupPersonality(draft, profile, enabled, change)
    }
    Panel {
        Heading("内容与限制")
        PortraitGroupFlags(listOf(GroupOption.Political, GroupOption.Unlimited), draft, enabled, change)
    }
}

/** 各主题共用同一份人格列表、概率继承规则和校验提示。 */
@Composable
internal fun GroupPersonality(
    draft: GroupDraft,
    profile: GroupProfile,
    enabled: Boolean = true,
    change: (GroupDraft) -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton({ expanded = true }, Modifier.fillMaxWidth(), enabled = enabled) {
            Text("群人格 · " + draft.persona.ifEmpty { "使用默认人格" })
        }
        DropdownMenu(expanded && enabled, { expanded = false }) {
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
    Probability("主动回复基础概率", draft.randomPercent, profile.randomDefault, enabled) { change(draft.copy(randomPercent = it)) }
    Probability("随机语音概率", draft.voicePercent, profile.voiceDefault, enabled) { change(draft.copy(voicePercent = it)) }
    Hint("填 0 至 100，留空继承系统默认。随机语音概率仅在触发回复后生效。")
}

/** 只为成功加载的群显示可保存表单，删除独立确认。 */
@Composable
fun GroupDetail(model: BoardModel) {
    if (LocalAppearance.current == Appearance.Endfield) {
        StationGroups(model)
        return
    }
    val profile = model.groupDetail
    if (profile == null) {
        if (model.online && !model.busy) TextButton(model::refresh) { Text("重试加载群设置") }
        return
    }
    var original by remember(profile.saved.id) { mutableStateOf(profile.saved) }
    var draft by remember(profile.saved.id) { mutableStateOf(profile.saved) }
    var discard by remember(profile.saved.id) { mutableStateOf(false) }
    val dirty = draft != original
    val active = model.online && !model.busy && model.operationId.isEmpty()
    // 重新进入前台后保留本地修改，远端并发修改时不能将新版本作为旧草稿的提交依据。
    LaunchedEffect(profile) {
        if (!dirty) { original = profile.saved; draft = profile.saved }
    }
    BackHandler(enabled = dirty && active) { discard = true }
    if (discard && active) ConfirmSettings("离开将放弃本群未保存的设置。", { discard = false }, model::back)
    if (original != profile.saved) {
        Panel {
            Heading("群设置已变更")
            Hint("服务器上的配置已更新，请重新载入后再编辑。未保存的本地修改将丢弃。")
            OutlinedButton({ original = profile.saved; draft = profile.saved }, enabled = active) { Text("载入最新设置") }
        }
        return
    }
    GroupOptions(draft, profile, active) { if (!model.busy) draft = it }
    draft.editProblem(profile)?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    GroupCommit(model, profile, draft)
}

/** 保存按钮和横屏纠错入口使用同一套校验，防止切换页签后禁用原因不可见。 */
internal fun GroupDraft.editProblem(profile: GroupProfile): String? = when {
    name.trim().length > 128 -> "群备注不能超过 128 个字符。"
    !validPercent(randomPercent) -> "主动回复基础概率须为 0 至 100，或留空。"
    !validPercent(voicePercent) -> "随机语音概率须为 0 至 100，或留空。"
    persona.isNotEmpty() && persona !in profile.personas -> "原人格已不存在，请重新选择。"
    else -> null
}

/** 写入校验、目标文案与二次确认共用，横屏将移除和保存放在操作区两端。 */
@Composable
internal fun GroupCommit(model: BoardModel, profile: GroupProfile, draft: GroupDraft) {
    var removing by remember(profile) { mutableStateOf<Boolean?>(null) }
    val valid = draft.editProblem(profile) == null
    val active = model.online && !model.busy && model.operationId.isEmpty()
    val canSave = valid && active && draft != profile.saved
    if (LocalAppearance.current == Appearance.Endfield) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            TextButton({ removing = true }, enabled = active, contentPadding = PaddingValues(horizontal = 4.dp)) {
                Text("移出管理列表", color = MaterialTheme.colorScheme.error)
            }
            Spacer(Modifier.weight(1f))
            Button({ removing = false }, enabled = canSave, shape = boardShape(4.dp)) { Text("保存群设置") }
        }
    } else {
        Button({ removing = false }, Modifier.fillMaxWidth(), enabled = canSave) {
            Text("保存群设置")
        }
        TextButton({ removing = true }, Modifier.fillMaxWidth(), enabled = active,
            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) {
            Text("移出管理列表")
        }
    }
    removing?.takeIf { active }?.let { remove ->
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
    if (LocalAppearance.current == Appearance.Endfield) {
        if (model.controls == null) {
            StationScroll {
                Receipt(model)
                if (model.online && !model.busy) OutlinedButton(model::refresh) { Text("重试加载私聊设置") }
            }
            return
        }
        StationColumns(.36f, left = {
            PrivateSwitch(model)
            Receipt(model)
        }, right = {
            Panel { PrivateAccounts(model) }
        })
        return
    }
    if (model.controls == null) {
        Receipt(model)
        if (model.online && !model.busy) OutlinedButton(model::refresh) { Text("重试加载私聊设置") }
        return
    }
    PrivateSwitch(model)
    Receipt(model)
    Panel { PrivateAccounts(model) }
}

/** 全局开关不改变单个账号的权限，在横屏管理页和详情页共用。 */
@Composable
internal fun PrivateSwitch(model: BoardModel, showDetail: Boolean = false) {
    val state = model.controls ?: return
    val enabled = state.getJSONObject("policy").getBoolean("privateEnabled")
    val active = model.online && !model.busy && model.operationId.isEmpty()
    Panel {
        if (LocalAppearance.current == Appearance.Endfield) Fact("全局私聊", if (enabled) "已开启" else "已关闭")
        else PortraitActionLine(200.dp, content = { modifier -> Box(modifier) { Heading("全局私聊") } },
            action = { modifier -> Box(modifier) { PortraitState(if (enabled) "已开启" else "已关闭") } })
        Hint("关闭后不响应私聊，也不向私聊发送任务结果或通知。重新开启不会清空名单。")
        val action = if (enabled) "关闭私聊" else "开启私聊"
        val toggle: @Composable () -> Unit = {
            FilledTonalButton({ model.requestControl("private", action, !enabled) }, enabled = active) { Text(action) }
        }
        if (showDetail) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                toggle()
                OutlinedButton({ model.navigate(Page.PrivateDetail) }, enabled = active) { Text("私聊详细设置") }
            }
        } else {
            toggle()
        }
    }
}

/** 私聊提取名单只在读取成功后开放增删，始终要求用户复核目标号码。 */
@Composable
private fun PrivateAccounts(model: BoardModel) {
    val active = model.online && !model.busy && model.operationId.isEmpty()
    Heading("私聊提取 JM")
    Hint("只有名单中的 QQ 号可以在私聊里提取 PDF。需要同时开启全局私聊。")
    val accounts = model.privateAccounts
    if (accounts == null) {
        if (active) TextButton(model::refresh) { Text("重试加载名单") }
        return
    }
    var id by remember { mutableStateOf("") }
    // 名单在确认期间发生变化时，关闭旧弹窗，不能把“添加”静默改为“移除”。
    var selected by remember(accounts) { mutableStateOf<String?>(null) }
    val input: @Composable (Modifier) -> Unit = { modifier ->
        OutlinedTextField(id, { id = it.trim() }, modifier, singleLine = true, label = { Text("QQ 号") },
            enabled = active && accounts.size < 200, isError = id.isNotBlank() && !validAccount(id),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
    }
    val add: @Composable (Modifier) -> Unit = { modifier ->
        Button({ selected = id }, modifier, enabled = active && validAccount(id) && id !in accounts && accounts.size < 200) {
            Text("添加账号")
        }
    }
    if (LocalAppearance.current == Appearance.Endfield) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            input(Modifier.weight(1f))
            add(Modifier)
        }
    } else {
        PortraitActionLine(250.dp, input, add)
        if (accounts.isNotEmpty()) Hint("已授权 ${accounts.size} / 200 个账号")
    }
    if (id in accounts) Hint("此账号已在名单中。")
    else if (id.isNotBlank() && !validAccount(id)) Hint("QQ 号应为 5 至 12 位数字，首位不能为零。")
    if (accounts.size >= 200) Hint("名单已满（200 个账号）")
    if (accounts.isEmpty()) Hint("暂无允许的账号")
    accounts.forEach { account ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(account, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
            OutlinedButton({ selected = account }, enabled = active) { Text("移除") }
        }
    }
    selected?.takeIf { active }?.let { account ->
        val remove = account in accounts
        ConfirmSettings((if (remove) "移除" else "授予") + " QQ $account 的私聊提取权限？", { selected = null }) {
            model.changeAccount(account, remove)
            if (!remove) id = ""
        }
    }
}
