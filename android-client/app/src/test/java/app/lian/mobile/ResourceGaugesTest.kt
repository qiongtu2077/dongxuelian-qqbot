package app.lian.mobile

import app.lian.mobile.data.ResourceSummary
import app.lian.mobile.ui.gaugeReadings
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 覆盖实测比例、可用容量、采样缺失和零值。 */
class ResourceGaugesTest {
    /** 用与 resource/status 一致的字段构造隔离快照。 */
    private fun sample(available: Long?, total: Long?, data: JSONObject = JSONObject()) =
        gaugeReadings(ResourceSummary(available, total, 0, "small", data, emptyList()))

    /** 磁盘的预留空间不计入可用值，使用比例必须来自文件系统。 */
    @Test fun measuredReadings() {
        val data = JSONObject("""{"cpu":{"percent":18.4},"disk":{"filesystem":{"usedPercent":40.5,"availableMb":512,"totalMb":1024}}}""")
        val readings = sample(512, 2048, data)
        assertEquals(listOf("已用内存","处理器占比","可用内存","磁盘使用"), readings.map { it.label })
        assertEquals(listOf(75.0, 18.4, 25.0, 40.5), readings.map { it.percent })
        assertEquals("1.50 GB / 2.00 GB", readings[0].detail)
        assertEquals("可用 512 MB", readings[3].detail)
    }

    /** 真实的 0% 和 100% 必须与未采样明确区分。 */
    @Test fun limitsAndMissingSamples() {
        val empty = sample(0, 1024, JSONObject("""{"cpu":{"percent":0}}"""))
        assertEquals(listOf(100.0, 0.0, 0.0, null), empty.map { it.percent })
        assertEquals(0.0, sample(1024,1024).first().percent)
        for (bad in listOf(sample(null,null), sample(0,0), sample(-1,1024), sample(1025,1024))) {
            bad.forEach { assertNull(it.percent) }
        }
        val invalid = JSONObject("""{"cpu":{"percent":101},"disk":{"filesystem":{"usedPercent":-1}}}""")
        sample(null,null,invalid).forEach { assertNull(it.percent) }
    }
}
