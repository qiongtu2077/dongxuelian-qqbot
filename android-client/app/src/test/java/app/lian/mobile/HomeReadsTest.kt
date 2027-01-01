package app.lian.mobile

import app.lian.mobile.HomeReads.Part
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import org.junit.Assert.*
import org.junit.Test

/** 用受控的网络等待验证首页各项的独立更新、复用与取消。 */
class HomeReadsTest {
    /** 资源迟迟不返回时，今日统计先可用，重复刷新只保留一份采样。 */
    @Test fun independentResultsAndSingleRequest() = runBlocking {
        val reads = HomeReads(this, { throw it }) { 0L }
        val release = CountDownLatch(1)
        val today = CompletableDeferred<Int>()
        var resource = 41
        reads.load(Part.Resources, true, {
            check(release.await(5, TimeUnit.SECONDS))
            63
        }) { resource = it }
        reads.load(Part.Resources, true, { error("重复请求") }) {}
        reads.load(Part.Today, true, { 17 }) { today.complete(it) }
        try {
            assertEquals(17, withTimeout(3000) { today.await() })
            assertEquals(41, resource)
            assertTrue(reads.loading)
            assertTrue(reads.resourceLoading)
        } finally {
            release.countDown()
        }
        reads.awaitIdle()
        assertEquals(63, resource)
        assertFalse(reads.loading)
    }

    /** 用单调时间模拟切页、手动刷新、读数过期、失败重试和断开绑定。 */
    @Test fun reuseOnlySuccessfulCurrentSessionValues() = runBlocking {
        var time = 100L
        var failures = 0
        val reads = HomeReads(this, { failures++ }) { time }
        var value = 1
        reads.received(Part.Account)
        reads.cancel()
        time += 29_999L
        reads.load(Part.Account, false, { error("过早刷新") }) {}
        assertFalse(reads.loading)
        reads.load(Part.Account, true, { 2 }) { value = it }
        yield()
        reads.awaitIdle()
        assertEquals(2, value)
        time += 30_000L
        reads.load(Part.Account, false, { throw IOException() }) {}
        yield()
        reads.awaitIdle()
        assertEquals(1, failures)
        assertTrue(reads.failed)
        assertEquals(2, value)
        reads.load(Part.Account, false, { 3 }) { value = it }
        yield()
        reads.awaitIdle()
        assertEquals(3, value)
        assertFalse(reads.failed)
        reads.cancel(clear = true)
        reads.load(Part.Account, false, { 4 }) { value = it }
        yield()
        reads.awaitIdle()
        assertEquals(4, value)
    }

    /** 切进本地页面或其他栏目时，未结束的提醒签收不会堵住首页，也不会重复提交。 */
    @Test fun reminderCannotBlockOrRunTwice() = runBlocking {
        val reads = HomeReads(this, { throw it }) { 0L }
        val release = CountDownLatch(1)
        var confirmed = 0
        reads.load(Part.Reminders, true, { check(release.await(3, TimeUnit.SECONDS)) }) { confirmed++ }
        yield()
        try {
            reads.cancel()
            reads.load(Part.Reminders, true, { error("重复签收") }) {}
            assertFalse(reads.loading)
            assertTrue(reads.pollingAlerts)
        } finally {
            release.countDown()
        }
        reads.awaitIdle()
        assertEquals(1, confirmed)
        assertFalse(reads.pollingAlerts)
    }

    /** 旧连接在新值发布后才返回，成功和异常都不得再交给当前界面。 */
    @Test fun staleSuccessAndErrorCannotReplaceNewPage() = runBlocking {
        val reads = HomeReads(this, { throw it }) { 0L }
        val release = CountDownLatch(1)
        val started = CountDownLatch(2)
        val fresh = CompletableDeferred<Unit>()
        var value = 0
        reads.load(Part.Resources, false, {
            started.countDown()
            check(release.await(5, TimeUnit.SECONDS))
            1
        }) { value = it }
        reads.load(Part.Today, false, {
            started.countDown()
            check(release.await(5, TimeUnit.SECONDS))
            throw IOException()
        }) {}
        yield()
        try {
            assertTrue(started.await(2, TimeUnit.SECONDS))
            reads.cancel(clear = true)
            assertFalse(reads.loading)
            reads.load(Part.Resources, false, { 2 }) {
                value = it
                fresh.complete(Unit)
            }
            withTimeout(2000) { fresh.await() }
        } finally {
            release.countDown()
        }
        reads.awaitIdle()
        assertEquals(2, value)
        assertFalse(reads.loading)
    }
}
