package app.lian.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 分栏只依赖实测可用宽度，键盘弹起不能让控件反复换栏。 */
class StationDisplayTest {
    /** 从旧版没有显示偏好的安装升级时保持原始倍率。 */
    @Test fun defaultsAndLimits() {
        assertEquals(StationDisplay(100, 100, 0), StationDisplay().bounded())
        assertEquals(StationDisplay(90, 130, -10), StationDisplay(0, 200, -90).bounded())
        assertEquals(StationDisplay(115, 85, 10), StationDisplay(150, -5, 88).bounded())
    }

    /** 用户指定的相对偏移作用于各自的初始比例，窄窗先保证两侧底线。 */
    @Test fun offsetAndSmallWindow() {
        val display = StationDisplay(splitOffset = 10)
        assertEquals(400f, display.leadingWidth(800f, .40f, 1f)!!, .01f)
        assertEquals(480f, display.leadingWidth(800f, .50f, 1f)!!, .01f)
        assertNull(display.leadingWidth(440f, .40f, 1f))
        assertNull(display.leadingWidth(500f, .40f, 1.3f))
        assertEquals(192f, StationDisplay().leadingWidth(456f, .32f, 1f)!!, .01f)
    }

    /** 覆盖小屏和超宽屏、系统大字及三种可调范围的交叉边界。 */
    @Test fun readablePanesAtExtremes() {
        for (width in listOf(320, 540, 640, 760, 800, 1024, 1440)) {
            for (ui in listOf(90, 100, 115)) for (font in listOf(85, 100, 130)) {
                val net = width * 100f / ui - 38f
                for (shift in listOf(-10, 0, 10)) for (base in listOf(.32f, .4f, .55f)) {
                    val value = StationDisplay(ui, font, shift)
                    for (system in listOf(1f, 1.5f, 2f)) {
                        val left = value.leadingWidth(net, base, font / 100f * system) ?: continue
                        assertTrue(left >= 192f && net - left >= 263.99f)
                    }
                }
            }
        }
    }
}
