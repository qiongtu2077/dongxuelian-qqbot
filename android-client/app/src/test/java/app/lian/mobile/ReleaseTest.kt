package app.lian.mobile

import app.lian.mobile.auth.digest
import app.lian.mobile.update.*
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.URI
import java.util.concurrent.CancellationException
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** 使用本地清单和内存流覆盖换源、断线、取消及摘要检查。 */
class ReleaseTest {
    private val apk = "test artifact".toByteArray()
    private val source = ReleaseSource(URI("https://downloads.example.org/android/latest.json"))

    /** 只把构建源作为下载地址的依据。 */
    private fun manifest() = JSONObject().put("code",21).put("name","2.0.1")
        .put("date","2026-12-21").put("notes","测试修复").put("bytes",apk.size)
        .put("sha256",digest(apk)).put("url","https://robot.example.org/override.apk")

    /** 官方、派生仓库和独立源生成独立路径，机器人或第三方跳转不能改写。 */
    @Test fun sourceIsolation() {
        assertEquals("https://downloads.example.org/android/LianBoard.apk",source.parse(manifest().toString()).apk.toString())
        for (repo in listOf("owner/app","fork/mobile")) {
            val url = "https://github.com/$repo/releases/latest/download/"
            val github = ReleaseSource(URI(url+"latest.json"))
            assertEquals(url+"LianBoard.apk",github.parse(manifest().toString()).apk.toString())
            val redirect = github.redirect(github.manifest,"/$repo/releases/download/v2/latest.json")
            assertEquals("release-assets.githubusercontent.com",
                github.redirect(redirect,"https://release-assets.githubusercontent.com/item?expires=1").host)
        }
        for (target in listOf("http://downloads.example.org/file","https://bad.example.org/file","https://user@downloads.example.org/file")) {
            assertThrows(IllegalArgumentException::class.java) { source.redirect(source.manifest,target) }
        }
        assertThrows(IllegalArgumentException::class.java) { ReleaseSource(URI("http://localhost/latest.json")) }
    }

    /** 负数、非整数、超大包、畸形摘要和日期都不能进入下载流程。 */
    @Test fun invalidMetadata() {
        for ((key,value) in listOf("code" to 3.2,"code" to -1,"bytes" to 0,"bytes" to 134217729,
                "date" to "2026-02-30","sha256" to "invalid","notes" to "")) {
            assertThrows(Exception::class.java) { source.parse(manifest().put(key,value).toString()) }
        }
    }

    /** 每次都必须检查完整长度和内容，不允许残缺或已经取消的产物继续安装。 */
    @Test fun partialCorruptAndCancelled() {
        val release = source.parse(manifest().toString())
        for (bytes in listOf(apk.drop(1).toByteArray(),apk + 0,ByteArray(apk.size))) {
            assertThrows(Exception::class.java) { verifiedCopy(bytes.inputStream(),ByteArrayOutputStream(),release) {} }
        }
        assertThrows(CancellationException::class.java) {
            verifiedCopy(apk.inputStream(),ByteArrayOutputStream(),release) { throw CancellationException() }
        }
        val offline = object : InputStream() {
            /** 模拟远端断开。 */
            override fun read(): Int = throw IOException()
        }
        assertThrows(IOException::class.java) { verifiedCopy(offline,ByteArrayOutputStream(),release) {} }
        val output = ByteArrayOutputStream()
        verifiedCopy(apk.inputStream(),output,release) {}
        assertArrayEquals(apk,output.toByteArray())
    }
}
