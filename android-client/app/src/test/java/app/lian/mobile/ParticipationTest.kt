package app.lian.mobile

import app.lian.mobile.auth.ClientFailure
import app.lian.mobile.data.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** 锁定原生管理表单和服务端事务字段，避免覆盖空值或其它群的设置。 */
class ParticipationTest {
    private val original = GroupDraft("12345", "原群", GroupOption.entries.associateWith { it == GroupOption.Video },
        "示例", "", "0")

    /** 只构造单群读取接口已有的字段。 */
    private fun response(draft: GroupDraft) = JSONObject().put("settings", draft.payload())
        .put("personas", JSONArray(listOf("示例"))).put("defaults", JSONObject().put("randomRate", 0.008).put("voiceRate", 0.1))

    /** 空输入、禁用、默认概率和精确的小数概率不能互相替换。 */
    @Test fun roundTrip() {
        var writes = 0
        val api = ParticipationApi { path, body, method ->
            if (method == "GET") {
                assertEquals("groups/detail?groupId=12345", path)
                response(original)
            } else {
                assertEquals("PUT", method)
                assertEquals("groups/detail", path)
                val saved = checkNotNull(body)
                assertEquals(13, saved.length())
                assertTrue(saved.getBoolean("videoEnabled"))
                assertTrue(saved.isNull("voiceRate"))
                assertEquals(0.0025, saved.getDouble("randomRate"), 0.0)
                writes++
                JSONObject().put("ok", true).put("settings", saved)
            }
        }
        val profile = api.group("12345")
        assertEquals(original, profile.saved)
        assertEquals("0.8", profile.randomDefault)
        assertEquals("10", profile.voiceDefault)
        api.save(original, original.copy(randomPercent = "0.25", voicePercent = ""))
        assertEquals(1, writes)
    }

    /** 另一台设备改变设置后，本机旧草稿不得写回。 */
    @Test fun rejectStaleEdit() {
        val api = ParticipationApi { _, _, method ->
            assertEquals("GET", method)
            response(original.copy(name = "新备注"))
        }
        assertThrows(ClientFailure::class.java) { api.save(original, original.copy(voicePercent = "5")) }
    }

    /** 群号、账号与概率分别按正式接口检查。 */
    @Test fun boundaries() {
        assertTrue(validGroupId("1".repeat(20)))
        assertFalse(validGroupId("1".repeat(21)))
        assertFalse(validGroupId("01"))
        assertTrue(validAccount("10000"))
        assertFalse(validAccount("1000"))
        assertFalse(validAccount("1".repeat(13)))
        for (value in listOf("", "0", "100", "3.14")) assertTrue(validPercent(value))
        for (value in listOf("100.01", "1e2", "NaN", "-1", "3%")) assertFalse(validPercent(value))
    }
}
