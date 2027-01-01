package app.lian.mobile

import android.view.Surface
import androidx.compose.ui.geometry.Offset
import app.lian.mobile.ui.StationMotion
import org.junit.Assert.*
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin

/** 传入合成旋转矩阵，避免测试依赖真实传感器或模拟器的初始角度。 */
class StationMotionTest {
    private val motion = StationMotion().apply { resume(true) }

    /** 绕设备 Y 轴旋转，模拟在不同握持角度打开首页。 */
    private fun rotation(angle: Float) = floatArrayOf(
        cos(angle), 0f, sin(angle), 0f, 1f, 0f, -sin(angle), 0f, cos(angle)
    )

    // --- 方向、静置和漂移 --- //

    /** 正反横屏的纵向偏移相反，方向改变和前台恢复后首帧归零。 */
    @Test fun relativeTiltAndReset() {
        for ((screen, sign) in listOf(Surface.ROTATION_90 to 1, Surface.ROTATION_270 to -1)) {
            motion.orient(rotation(0.7f), screen, 0L)
            assertEquals(Offset.Zero, motion.target)
            motion.orient(rotation(0.8f), screen, 20_000_000L)
            assertTrue(motion.target.y * sign in 0.4f..0.5f)
            motion.orient(rotation(1.4f), screen, 40_000_000L)
            assertEquals(sign.toFloat(), motion.target.y, 0.0001f)
            motion.advance(0.1f)
        }
        motion.resume(false)
        assertEquals(Offset.Zero, motion.position.value)
        motion.resume(true)
        motion.orient(rotation(-1.1f), Surface.ROTATION_270, 60_000_000L)
        assertEquals(Offset.Zero, motion.target)
    }

    /** 验证横向限幅、回中及静置死区。 */
    @Test fun horizontalAndStill() {
        motion.orient(rotation(0f), Surface.ROTATION_90, 0L)
        motion.orient(floatArrayOf(1f,0f,0f, 0f,0.8f,-0.6f, 0f,0.6f,0.8f), Surface.ROTATION_90, 20_000_000L)
        assertEquals(-1f, motion.target.x, 0.0001f)
        assertEquals(0f, motion.target.y, 0.0001f)
        motion.orient(rotation(0.002f), Surface.ROTATION_90, 40_000_000L)
        assertEquals(Offset.Zero, motion.target)
    }

    /** 模拟半分钟内约 1.7° 的缓慢漂移，再测试稳定持握和回中。 */
    @Test fun driftAndNoise() {
        for (i in 0..1500) {
            motion.orient(rotation(i * 0.00002f), Surface.ROTATION_90, i * 20_000_000L)
            assertEquals(Offset.Zero, motion.target)
        }
        motion.orient(rotation(0.13f), Surface.ROTATION_90, 30_020_000_000L)
        val held = motion.target
        assertTrue(held.y > 0.45f)
        repeat(500) {
            motion.orient(rotation(0.131f), Surface.ROTATION_90, 30_040_000_000L + it * 20_000_000L)
            assertEquals(held, motion.target)
        }
        motion.orient(rotation(0.03f), Surface.ROTATION_90, 40_040_000_000L)
        assertEquals(Offset.Zero, motion.target)
    }

    /** 斜向倾斜各轴等量变化，保持方向并将总行程限制在一个单位。 */
    @Test fun diagonalLimit() {
        motion.orient(rotation(0f), Surface.ROTATION_90, 0L)
        val r = 1f / kotlin.math.sqrt(2f)
        motion.orient(floatArrayOf(0.5f, -0.5f, r, -0.5f, 0.5f, r, -r, -r, 0f),
            Surface.ROTATION_90, 20_000_000L)
        assertEquals(1f, motion.target.getDistance(), 0.0001f)
        assertEquals(r, motion.target.x, 0.0001f)
        assertEquals(r, motion.target.y, 0.0001f)
    }

    // --- 指针与动画 --- //

    /** 无传感器时鼠标仍能移动并回中，禁用后忽略两种输入。 */
    @Test fun mouseOnlyAndDisabled() {
        assertEquals(Offset.Zero, motion.target)
        motion.hover(Offset(900f, -1f), 800, 400)
        assertEquals(Offset(1f, -1f), motion.target)
        motion.hover(null, 800, 400)
        assertEquals(Offset.Zero, motion.target)
        motion.resume(false)
        motion.hover(Offset.Zero, 800, 400)
        motion.orient(rotation(0f), Surface.ROTATION_90, 0L)
        motion.orient(rotation(1f), Surface.ROTATION_90, 20_000_000L)
        assertEquals(Offset.Zero, motion.target)
    }

    /** 鼠标优先，结束悬停后恢复最新姿态。 */
    @Test fun mouseOverridesTilt() {
        motion.orient(rotation(0f), Surface.ROTATION_270, 0L)
        motion.hover(Offset(400f, 200f), 800, 400)
        motion.orient(rotation(1f), Surface.ROTATION_270, 20_000_000L)
        assertEquals(Offset.Zero, motion.target)
        motion.hover(null, 800, 400)
        assertEquals(-1f, motion.target.y, 0.0001f)
    }

    /** 迟到的首个姿态样本不打断鼠标，拖出视口后松开才能恢复倾斜。 */
    @Test fun mouseDragOutOfBounds() {
        motion.hover(Offset(600f, 200f), 800, 400)
        motion.advance(0.06f)
        val locked = motion.position.value
        motion.orient(rotation(0f), Surface.ROTATION_90, 0L)
        assertEquals(locked, motion.position.value)
        motion.hold(true, touch = false)
        motion.hover(null, 800, 400)
        motion.orient(rotation(0.5f), Surface.ROTATION_90, 20_000_000L)
        motion.advance(0.06f)
        assertEquals(locked, motion.position.value)
        motion.hold(false, touch = false)
        assertEquals(1f, motion.target.y, 0.0001f)
    }

    /** 动画中途按下后锁住绘制位置，手指松开后平滑追随最新姿态。 */
    @Test fun holdDuringGesture() {
        motion.orient(rotation(0f), Surface.ROTATION_90, 0L)
        motion.hover(Offset(800f, 200f), 800, 400)
        motion.advance(0.06f)
        val locked = motion.position.value
        assertTrue(locked.x in 0.6f..0.65f)
        motion.hold(true, touch = true)
        motion.orient(rotation(0.5f), Surface.ROTATION_90, 20_000_000L)
        repeat(10) { motion.advance(0.02f) }
        assertEquals(locked, motion.position.value)
        motion.hold(false, touch = true)
        motion.advance(0.02f)
        assertTrue(motion.position.value.x < locked.x)
        assertTrue(motion.position.value.y > 0f)
        repeat(20) { motion.advance(0.02f) }
        assertEquals(motion.target, motion.position.value)
    }

    /** 60 与 120 赫兹画面经过相同时长应移动相同距离，退出悬停后准确归零。 */
    @Test fun frameRateIndependent() {
        val fast = StationMotion().apply { resume(true) }
        motion.hover(Offset.Zero, 800, 400)
        fast.hover(Offset.Zero, 800, 400)
        repeat(6) { motion.advance(1f / 60f) }
        repeat(12) { fast.advance(1f / 120f) }
        assertEquals(motion.position.value.x, fast.position.value.x, 0.0001f)
        motion.hover(null, 800, 400)
        repeat(30) { motion.advance(1f / 60f) }
        assertEquals(Offset.Zero, motion.position.value)
    }
}
