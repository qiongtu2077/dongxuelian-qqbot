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

    /** 正反横屏的纵向偏移相反，方向改变和前台恢复后首帧归零。 */
    @Test fun relativeTiltAndReset() {
        for ((screen, sign) in listOf(Surface.ROTATION_90 to 1, Surface.ROTATION_270 to -1)) {
            motion.orient(rotation(0.7f), screen)
            assertEquals(Offset.Zero, motion.target)
            motion.orient(rotation(0.8f), screen)
            assertTrue(motion.target.y * sign in 0.4f..0.5f)
            motion.orient(rotation(1.4f), screen)
            assertEquals(Offset(0f, sign.toFloat()), motion.target)
        }
        motion.resume(false)
        motion.resume(true)
        motion.orient(rotation(-1.1f), Surface.ROTATION_270)
        assertEquals(Offset.Zero, motion.target)
    }

    /** 验证横向限幅、回中及静置死区。 */
    @Test fun horizontalAndStill() {
        motion.orient(rotation(0f), Surface.ROTATION_90)
        motion.orient(floatArrayOf(1f,0f,0f, 0f,0.8f,-0.6f, 0f,0.6f,0.8f), Surface.ROTATION_90)
        assertEquals(Offset(-1f, 0f), motion.target)
        motion.orient(rotation(0.002f), Surface.ROTATION_90)
        assertEquals(Offset.Zero, motion.target)
    }

    /** 无传感器时鼠标仍能移动并回中，禁用后忽略两种输入。 */
    @Test fun mouseOnlyAndDisabled() {
        assertEquals(Offset.Zero, motion.target)
        motion.hover(Offset(900f, -1f), 800, 400)
        assertEquals(Offset(1f, -1f), motion.target)
        motion.hover(null, 800, 400)
        assertEquals(Offset.Zero, motion.target)
        motion.resume(false)
        motion.hover(Offset.Zero, 800, 400)
        motion.orient(rotation(0f), Surface.ROTATION_90)
        motion.orient(rotation(1f), Surface.ROTATION_90)
        assertEquals(Offset.Zero, motion.target)
    }

    /** 鼠标优先，结束悬停后恢复最新姿态。 */
    @Test fun mouseOverridesTilt() {
        motion.orient(rotation(0f), Surface.ROTATION_270)
        motion.hover(Offset(400f, 200f), 800, 400)
        motion.orient(rotation(1f), Surface.ROTATION_270)
        assertEquals(Offset.Zero, motion.target)
        motion.hover(null, 800, 400)
        assertEquals(Offset(0f, -1f), motion.target)
    }
}
