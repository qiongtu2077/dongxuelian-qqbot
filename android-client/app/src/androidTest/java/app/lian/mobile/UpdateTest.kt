package app.lian.mobile

import android.content.Intent
import androidx.test.platform.app.InstrumentationRegistry
import app.lian.mobile.auth.digest
import app.lian.mobile.update.*
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.net.URI
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** 使用下一版调试包与临时证书，在设备端真实解析 APK，完全离线运行。 */
class UpdateTest {
    private val runner = InstrumentationRegistry.getInstrumentation()
    private val context = runner.targetContext
    private val next = File(context.filesDir, "update-test/next.apk")
    private val wrong = File(context.filesDir, "update-test/wrong.apk")

    // --- 安装包身份 --- //

    /** 从下个版本生成测试清单，不依赖具体版本号。 */
    private fun metadata(file: File): JSONObject {
        val info = checkNotNull(context.packageManager.getPackageArchiveInfo(file.absolutePath, 0))
        return JSONObject().put("name", info.versionName).put("code", info.longVersionCode)
            .put("date", "2026-12-21").put("notes", "模拟更新")
            .put("sha256", digest(file.readBytes())).put("bytes", file.length())
    }

    /** 合法升级可通过，同版本、元数据错配、不同包、错签和改动内容均拒绝。 */
    @Test fun packageChecks() {
        val source = ReleaseSource(URI("https://example.invalid/latest.json"))
        val release = source.parse(metadata(next).toString())
        verifyPackage(context, next, release)
        val installed = File(context.applicationInfo.sourceDir)
        val other = File(runner.context.applicationInfo.sourceDir)
        val current = source.parse(metadata(installed).toString())
        // 仪器包没有版本名，模拟把它当成新版投递，必须在包名检查处拒绝。
        assertNotEquals(context.packageName, checkNotNull(context.packageManager.getPackageArchiveInfo(other.path, 0)).packageName)
        val resigned = source.parse(metadata(wrong).toString())
        assertEquals(release.code, resigned.code)
        assertEquals(release.name, resigned.name)
        assertThrows(IllegalStateException::class.java) { verifyPackage(context, installed, current) }
        assertThrows(IllegalStateException::class.java) { verifyPackage(context, other, release) }
        assertThrows(Exception::class.java) { verifyPackage(context, next, release.copy(code = release.code + 1)) }
        assertThrows(Exception::class.java) { verifyPackage(context, next, release.copy(name = "wrong")) }
        assertThrows(IllegalStateException::class.java) { verifyPackage(context, wrong, resigned) }

        // 清单也被改写时，不能只凭证书字段接受被改动的内容。
        val altered = next.copyTo(File(next.parentFile, "altered.apk"))
        RandomAccessFile(altered, "rw").use {
            it.seek(131072)
            val byte = it.read()
            it.seek(131072)
            it.write(byte xor 1)
        }
        val forged = release.copy(sha256 = digest(altered.readBytes()))
        assertThrows(Exception::class.java) { verifyPackage(context, altered, forged) }
    }

    // --- 更新流程 --- //

    /** 注入模拟网络，重用真实解析、复制、校验和 FileProvider 路径。 */
    @Test fun cancelAndRetry() = runBlocking {
        val data = metadata(next).toString().toByteArray()
        val blocked = CountDownLatch(1)
        val resume = CountDownLatch(1)
        val source = object : ReleaseSource(URI("https://example.invalid/latest.json")) {
            var reads = 0

            /** 首次检查断线，首次下载延后返回，后续请求正常。 */
            override fun fetch(uri: URI, limit: Long, consume: (InputStream) -> Unit) {
                if (uri == manifest) {
                    if (++reads == 1) throw IOException()
                    data.inputStream().use(consume)
                } else {
                    blocked.countDown()
                    check(resume.await(10, TimeUnit.SECONDS))
                    next.inputStream().use(consume)
                }
            }
        }
        val manual = Updates(context, this, source, automatic = false)
        manual.checkNow(false)
        assertFalse(manual.checking)
        val updates = Updates(context, this, source, automatic = true)
        updates.checkNow(false)
        withTimeout(10000) { while (updates.checking) delay(25) }
        assertTrue(updates.message.contains("重试"))
        updates.checkNow(false)
        assertEquals(1, source.reads)
        updates.checkNow(true)
        withTimeout(10000) { while (updates.checking) delay(25) }
        assertNotNull(updates.offer)
        updates.download()
        withTimeout(10000) { while (blocked.count != 0L) delay(25) }
        updates.later()
        resume.countDown()
        assertNull(updates.offer)
        assertNull(updates.ready)
        updates.checkNow(true)
        withTimeout(10000) { while (updates.checking) delay(25) }
        updates.download()
        withTimeout(30000) { while (updates.progress != null) delay(25) }
        val file = checkNotNull(updates.ready) { updates.message }
        val intent = installer(context, file)
        assertEquals("content", intent.data?.scheme)
        assertEquals(context.packageName + ".updates", intent.data?.authority)
        assertEquals("application/vnd.android.package-archive", intent.type)
        assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, intent.flags)
        assertThrows(IllegalArgumentException::class.java) { installer(context, next) }
        updates.installationReturned("已取消安装")
        assertNull(updates.ready)
        assertNull(updates.offer)
        assertTrue(file.delete())
        updates.checkNow(true)
        withTimeout(10000) { while (updates.checking) delay(25) }
        assertNotNull(updates.offer)
    }
}
