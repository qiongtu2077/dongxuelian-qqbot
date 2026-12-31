package app.lian.mobile.ui

import android.content.res.Configuration
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.view.Surface
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.animateOffsetAsState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.*
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlin.math.abs

// --- 相对姿态与输入优先级 --- //

/** 每次恢复和翻转屏幕都以首帧为基准。无姿态输入时仍可响应鼠标。 */
internal class StationMotion {
    private var rotation = -1
    private val origin = FloatArray(9)
    private var tilt by mutableStateOf(Offset.Zero)
    private var mouse by mutableStateOf<Offset?>(null)
    var active by mutableStateOf(false)
        private set
    val target get() = mouse ?: tilt

    /** 暂停后立即丢弃基准、悬停和晚到的事件。 */
    fun resume(enabled: Boolean) {
        active = enabled
        rotation = -1
        tilt = Offset.Zero
        mouse = null
    }

    /** 将新屏幕的法向量投影到初始屏幕的两个轴，避开欧拉角环绕和航向漂移。 */
    fun orient(matrix: FloatArray, displayRotation: Int) {
        if (!active) return
        if (rotation != displayRotation) {
            matrix.copyInto(origin)
            rotation = displayRotation
            tilt = Offset.Zero
            return
        }
        val x = matrix[2] * origin[0] + matrix[5] * origin[3] + matrix[8] * origin[6]
        val y = matrix[2] * origin[1] + matrix[5] * origin[4] + matrix[8] * origin[7]
        // 传感器的 Y 轴朝上，Compose 的 Y 轴朝下。横屏两向的轴映射相反。
        tilt = when (rotation) {
            Surface.ROTATION_90 -> Offset(limit(y), limit(x))
            Surface.ROTATION_180 -> Offset(limit(-x), limit(y))
            Surface.ROTATION_270 -> Offset(limit(-y), limit(-x))
            else -> Offset(limit(x), limit(-y))
        }
    }

    /** 忽略静置抖动，约 12 度达到最大行程。 */
    private fun limit(value: Float): Float {
        val distance = (abs(value) - 0.01f).coerceIn(0f, 0.2f) / 0.2f
        return if (value < 0 && distance > 0) -distance else distance
    }

    /** 悬停时以可视区中心为原点，离开时回到当前姿态。 */
    fun hover(position: Offset?, width: Int, height: Int) {
        if (!active) return
        mouse = position?.let {
            Offset((it.x * 2 / width - 1).coerceIn(-1f, 1f), (it.y * 2 / height - 1).coerceIn(-1f, 1f))
        }
    }
}

// --- 首页生命周期与图层 --- //

/** 只在开启视差的横屏首页位于前台时订阅旋转矢量。 */
@Composable
internal fun rememberStationMotion(enabled: Boolean): StationMotion {
    val view = LocalView.current
    val motion = remember { StationMotion() }
    if (enabled && LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE) {
        LifecycleResumeEffect(view) {
            motion.resume(true)
            val manager = view.context.getSystemService(SensorManager::class.java)
            val sensor = manager?.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR)
            val listener = object : SensorEventListener {
                private val matrix = FloatArray(9)

                /** 复用同一矩阵，随事件读取方向以处理横屏内的 180 度翻转。 */
                override fun onSensorChanged(event: SensorEvent) {
                    val display = view.display ?: return
                    SensorManager.getRotationMatrixFromVector(matrix, event.values)
                    motion.orient(matrix, display.rotation)
                }

                /** 视差不依赖绝对航向精度。 */
                override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit
            }
            if (sensor != null) manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_GAME)
            onPauseOrDispose {
                manager?.unregisterListener(listener)
                motion.resume(false)
            }
        }
    }
    return motion
}

/** 只观察鼠标悬停，不消费触摸、拖动或点击。 */
internal fun Modifier.stationHover(motion: StationMotion): Modifier = if (!motion.active) this else pointerInput(motion) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            val mouse = event.changes.firstOrNull { it.type == PointerType.Mouse } ?: continue
            when (event.type) {
                PointerEventType.Enter, PointerEventType.Move ->
                    if (!mouse.pressed) motion.hover(mouse.position, size.width, size.height)
                PointerEventType.Exit -> motion.hover(null, size.width, size.height)
            }
        }
    }
}

/** 临界阻尼平滑跟随目标，所有层共用同一个进度。 */
@Composable
internal fun StationMotion.displacement(): State<Offset> =
    animateOffsetAsState(target, spring(dampingRatio = 1f, stiffness = 190f,
        visibilityThreshold = Offset(0.005f, 0.005f)), label = "首页视差")

/** 在绘制阶段平移整层，保留子控件的点击区域和语义坐标。 */
internal fun Modifier.parallax(shift: State<Offset>, depth: Dp) = graphicsLayer {
    translationX = shift.value.x * depth.toPx()
    translationY = shift.value.y * depth.toPx() * 0.64f
}
