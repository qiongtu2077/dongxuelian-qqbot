package app.lian.mobile.data

import app.lian.mobile.auth.ClientFailure
import org.json.JSONObject
import java.math.BigDecimal

// --- 与控制台群详情表单一致的字段 --- //

enum class GroupOption(val key: String, val title: String) {
    Enabled("enabled", "总开关"), Abusive("abusiveEnabled", "嘴臭开关"),
    Random("randomEnabled", "主动回复"), Repeat("repeatEnabled", "复读"),
    Video("videoEnabled", "视频搬运"), Collection("collectionEnabled", "昵称与集合"),
    Political("politicalEnabled", "敏感内容检测"), Unlimited("summaryUnlimited", "解除上限白名单")
}

data class GroupDraft(
    val id: String, val name: String, val flags: Map<GroupOption, Boolean>, val persona: String,
    val randomPercent: String, val voicePercent: String
) {
    /** 只序列化服务端允许的字段；空概率继承默认值，零值保留。 */
    fun payload(): JSONObject {
        require(validGroupId(id) && name.trim().length <= 128)
        return JSONObject().put("groupId", id).put("name", name.trim()).put("persona", persona).apply {
            GroupOption.entries.forEach { put(it.key, flags.getValue(it)) }
            put("randomRate", rate(randomPercent))
            put("voiceRate", rate(voicePercent))
        }
    }
}

data class GroupProfile(val saved: GroupDraft, val personas: List<String>, val randomDefault: String, val voiceDefault: String)

private val groupPattern = Regex("[1-9][0-9]{0,19}")
private val accountPattern = Regex("[1-9][0-9]{4,11}")
private val percentPattern = Regex("[0-9]{1,3}(?:[.][0-9]{1,16})?")

/** 群号沿用服务端的非零开头数字规则。 */
fun validGroupId(id: String) = groupPattern.matches(id)

/** 允许名单仅接受与控制台一致的 QQ 号。 */
fun validAccount(id: String) = accountPattern.matches(id)

/** 限制用户填写的百分数，保留服务端返回的有效小数精度。 */
fun validPercent(text: String) = text.isEmpty() ||
    (percentPattern.matches(text) && text.toBigDecimal() <= BigDecimal(100))

/** 将表单百分数还原为零到一之间的概率。 */
private fun rate(text: String): Any {
    require(validPercent(text))
    return if (text.isEmpty()) JSONObject.NULL else text.toBigDecimal().movePointLeft(2).toDouble()
}

/** 仅显式的 null 表示继承默认值。 */
private fun JSONObject.percent(key: String): String {
    val value = get(key)
    if (value === JSONObject.NULL) return ""
    require(value is Number && value.toDouble() in 0.0..1.0)
    return value.toString().toBigDecimal().movePointRight(2).stripTrailingZeros().toPlainString()
}

// --- 固定管理路由 --- //

/** 群管理与私聊授权共用控制台原有事务，调用方负责短期设备授权。 */
internal class ParticipationApi(private val request: (String, JSONObject?, String) -> JSONObject) {
    /** 查询指定群并校验响应归属，缺失字段不能用默认值覆盖。 */
    fun group(id: String): GroupProfile {
        require(validGroupId(id))
        val response = request("groups/detail?groupId=$id", null, "GET")
        val data = response.getJSONObject("settings")
        require(data.getString("groupId") == id)
        val saved = GroupDraft(id, data.getString("name"), GroupOption.entries.associateWith { data.getBoolean(it.key) },
            data.getString("persona"), data.percent("randomRate"), data.percent("voiceRate"))
        val choices = response.getJSONArray("personas")
        val defaults = response.getJSONObject("defaults")
        return GroupProfile(saved, List(choices.length()) { choices.getString(it) },
            defaults.percent("randomRate"), defaults.percent("voiceRate"))
    }

    /** 保存前回读原配置，避免把其他管理员刚更改的字段带回旧值。 */
    fun save(original: GroupDraft, draft: GroupDraft) {
        require(original.id == draft.id)
        val latest = group(original.id)
        if (latest.saved != original) throw ClientFailure("群设置已变更，请返回列表重新打开后再编辑。")
        if (draft.persona.isNotEmpty() && draft.persona !in latest.personas) throw ClientFailure("所选人格已不存在，请重新选择。")
        val reply = request("groups/detail", draft.payload(), "PUT")
        check(reply.getBoolean("ok") && reply.getJSONObject("settings").getString("groupId") == original.id)
    }

    /** 添加群默认不启用，移出列表不删除原有功能配置。 */
    fun manage(id: String, remove: Boolean) {
        require(validGroupId(id))
        check(request("groups", JSONObject().put("groupId", id), if (remove) "DELETE" else "POST").getBoolean("ok"))
    }

    /** 列表只影响私聊提取权限，增删后使用服务端返回的完整名单。 */
    fun accounts(id: String? = null, remove: Boolean = false): List<String> {
        val body = id?.let { require(validAccount(it)); JSONObject().put("userId", it) }
        val method = when { id == null -> "GET"; remove -> "DELETE"; else -> "POST" }
        val rows = request("jm-allowlist", body, method).getJSONArray("accounts")
        return List(rows.length()) { rows.getString(it) }
    }
}
