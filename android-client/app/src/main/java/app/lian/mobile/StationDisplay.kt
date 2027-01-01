package app.lian.mobile

/** 终末地的本机显示偏好。分栏偏移为百分点，各页面保留自己的初始比例。 */
data class StationDisplay(
    val uiPercent: Int = 100,
    val fontPercent: Int = 100,
    val splitOffset: Int = 0
) {
    /** 从本地恢复和滑块提交时使用同一组边界，避免无效密度令设置页不可用。 */
    fun bounded() = StationDisplay(
        uiPercent.coerceIn(uiRange), fontPercent.coerceIn(fontRange), splitOffset.coerceIn(splitRange)
    )

    /** 扣除间距后优先保证两侧可读宽度，空间不足时改为顺序阅读。 */
    fun leadingWidth(available: Float, preferred: Float, fontScale: Float): Float? {
        val extra = (fontScale - 1f).coerceIn(0f, 1f)
        val minimumLeft = 192f + 72f * extra
        val minimumRight = 264f + 92f * extra
        if (available < minimumLeft + minimumRight) return null
        return (available * (preferred + splitOffset / 100f)).coerceIn(minimumLeft, available - minimumRight)
    }

    companion object {
        val uiRange = 90..115
        val fontRange = 85..130
        val splitRange = -10..10
    }
}
