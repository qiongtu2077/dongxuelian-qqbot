package app.lian.mobile.ui

import android.content.res.Configuration
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.view.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.*
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.channels.Channel
import kotlin.math.exp

/** 横屏纵向余量较小，图层和跨图层连接线统一按此比例移动。 */
internal const val STATION_DEPTH_Y = 0.64f

// --- 相对姿态与输入优先级 --- //

/** 每次恢复和翻转屏幕都以首帧为基准。无姿态输入时仍可响应鼠标。 */
internal class StationMotion {
    private var rotation = -1
    private val origin = FloatArray(9)
    private var center = Offset.Zero
    private var lastSample = 0L
    private var tilt = Offset.Zero
    private var mouse: Offset? = null
    private var pressed = false
    private val frames = Channel<Unit>(Channel.CONFLATED)
    private val shift = mutableStateOf(Offset.Zero)
    val position: State<Offset> get() = shift
    var active by mutableStateOf(false)
        private set
    val target get() = if (pressed) shift.value else mouse ?: tilt

    /** 暂停后立即丢弃基准、悬停和晚到的事件。 */
    fun resume(enabled: Boolean) {
        active = enabled
        rotation = -1
        pressed = false
        tilt = Offset.Zero
        mouse = null
        shift.value = Offset.Zero
    }

    /** 将新屏幕的法向量投影到初始屏幕的两个轴，避开欧拉角环绕。 */
    fun orient(matrix: FloatArray, displayRotation: Int, timestamp: Long) {
        if (!active) return
        if (rotation != displayRotation) {
            // 首个传感器样本可能晚于鼠标输入。只有真正翻转屏幕时才清掉旧坐标。
            if (rotation != -1) {
                mouse = null
                shift.value = Offset.Zero
            }
            matrix.copyInto(origin)
            rotation = displayRotation
            lastSample = timestamp
            center = Offset.Zero
            tilt = Offset.Zero
            return
        }
        val x = matrix[2] * origin[0] + matrix[5] * origin[3] + matrix[8] * origin[6]
        val y = matrix[2] * origin[1] + matrix[5] * origin[4] + matrix[8] * origin[7]
        // 传感器的 Y 轴朝上，Compose 的 Y 轴朝下。横屏两向的轴映射相反。
        val raw = when (rotation) {
            Surface.ROTATION_90 -> Offset(y, x)
            Surface.ROTATION_180 -> Offset(-x, y)
            Surface.ROTATION_270 -> Offset(-y, -x)
            else -> Offset(x, -y)
        }
        val elapsed = timestamp - lastSample
        lastSample = timestamp
        val delta = raw - center
        val radius = delta.getDistance()
        val next = if (radius <= 0.01f) {
            // 游戏旋转矢量没有磁北参照。仅在约 0.57° 的静置区内慢速校准，不吞掉持续倾斜。
            center += delta * (elapsed / 2_000_000_000f).coerceIn(0f, 0.05f)
            Offset.Zero
        } else {
            // 按倾斜方向整体限幅，斜向动作与水平动作的最大行程相同。
            val amount = ((radius - 0.01f) / 0.19f).coerceAtMost(1f)
            delta * (amount / radius)
        }
        // 手持静止在非零角度时，过滤小于约 0.1° 的采样噪声，回中不受此限制。
        if (next == tilt || (next != Offset.Zero && (next - tilt).getDistanceSquared() < 0.0001f)) return
        tilt = next
        if (!pressed && mouse == null) frames.trySend(Unit)
    }

    /** 悬停时以可视区中心为原点，离开时回到当前姿态。 */
    fun hover(position: Offset?, width: Int, height: Int) {
        if (!active) return
        mouse = position?.let {
            Offset((it.x * 2 / width - 1).coerceIn(-1f, 1f), (it.y * 2 / height - 1).coerceIn(-1f, 1f))
        }
        if (!pressed) frames.trySend(Unit)
    }

    /** 按住期间固定在实际显示位置，松开后追随最新输入。触屏优先于残留的鼠标悬停。 */
    fun hold(down: Boolean, touch: Boolean) {
        if (!active) return
        if (pressed == down && !(touch && mouse != null)) return
        if (touch) mouse = null
        pressed = down
        if (!down) frames.trySend(Unit)
    }

    // --- 按显示帧平滑跟随 --- //

    /** 按帧间隔做指数平滑，约 140 毫秒完成九成位移，不越过目标。 */
    fun advance(seconds: Float) {
        if (shift.value == target) return
        val remaining = target - shift.value
        shift.value = if (remaining.getDistanceSquared() <= 0.000025f) target
            else shift.value + remaining * (1f - exp(-seconds / 0.06f))
    }

    /** 输入只唤醒一条帧循环。高频采样合并到下一帧，静置后不再申请帧。 */
    suspend fun follow() {
        for (signal in frames) {
            var lastFrame = 0L
            while (shift.value != target) {
                withFrameNanos { now ->
                    val seconds = if (lastFrame == 0L) 1f / 60 else (now - lastFrame) / 1_000_000_000f
                    lastFrame = now
                    advance(seconds)
                }
            }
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
                    motion.orient(matrix, display.rotation, event.timestamp)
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

/** 在子控件处理之前观察按压和悬停，不消费触摸、拖动或点击。 */
internal fun Modifier.stationHover(motion: StationMotion): Modifier = if (!motion.active) this else pointerInput(motion) {
    try {
        awaitPointerEventScope {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                val mouse = event.changes.firstOrNull { it.type == PointerType.Mouse }
                // 多指拖动时须等最后一指离开，避免滚动容器下的按钮移动。
                val down = event.changes.any { it.pressed }
                motion.hold(down, touch = down && mouse == null)
                if (mouse == null) continue
                when (event.type) {
                    PointerEventType.Enter, PointerEventType.Move, PointerEventType.Release -> if (!down) {
                        val point = mouse.position.takeIf { it.x >= 0 && it.x < size.width && it.y >= 0 && it.y < size.height }
                        motion.hover(point, size.width, size.height)
                    }
                    PointerEventType.Exit -> motion.hover(null, size.width, size.height)
                }
            }
        }
    } finally {
        motion.hold(false, touch = true)
    }
}

/** 只把共享状态传到图层，传感器更新不会触发整个首页重组。 */
@Composable
internal fun StationMotion.displacement(): State<Offset> {
    LaunchedEffect(this) { follow() }
    return position
}

/** 在绘制阶段平移整层，保留子控件的点击区域和语义坐标。 */
internal fun Modifier.parallax(shift: State<Offset>, depth: Dp) = graphicsLayer {
    translationX = shift.value.x * depth.toPx()
    translationY = shift.value.y * depth.toPx() * STATION_DEPTH_Y
}
