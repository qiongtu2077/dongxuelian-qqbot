"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.retainTraceDays = retainTraceDays;
exports.recordTraceStats = recordTraceStats;
exports.expiresAt = expiresAt;
exports.maintainTraceIndex = maintainTraceIndex;
const DAY = 86400000;
const EXCEPTIONS = new Set(['recovered', 'partial', 'failed', 'send_failed', 'unknown']);
// ---- 匿名统计 ----
/** 使用服务器本地日历分桶，与控制台的今日、昨日口径一致。 */
function localDay(at) {
    const date = new Date(at);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')].join('-');
}
/** 包含今天在内只保留最近三十个日历日，按日期计算以兼容当地夏令时。 */
function retainTraceDays(days, now) {
    const date = new Date(now);
    const cutoff = localDay(date.setDate(date.getDate() - 29));
    return days.filter(item => item.day >= cutoff);
}
/** 仅按日期创建计数桶，关闭参与的消息无需构造任何逐条记录。 */
function dayCounts(index, at) {
    const day = localDay(at);
    const found = index.meta.daily.find(entry => entry.day === day);
    if (found)
        return found;
    const entry = { day, anonymous: 0, exceptions: {} };
    index.meta.daily.push(entry);
    return entry;
}
/** 常规撤销、重启和随机排队到期不当作业务故障。 */
function isException(row) {
    return EXCEPTIONS.has(row.status) || (row.status === 'cancelled' && ['run_timeout', 'cleanup_failed'].includes(row.reason));
}
/** 按接收时间统计。终态更新时只改变异常分类，不以快照数计数。 */
function recordTraceStats(index, rows, anonymous) {
    if (anonymous)
        for (const [at, count] of anonymous)
            dayCounts(index, at).anonymous += count;
    for (const row of rows) {
        const previous = index.rows.get(row.id);
        if (previous && previous.updatedAt > row.updatedAt)
            continue;
        index.expires = Math.min(index.expires, expiresAt(row));
        if (previous?.status === row.status && previous.reason === row.reason)
            continue;
        if (previous && isException(previous)) {
            const counts = dayCounts(index, previous.at).exceptions;
            const remaining = (counts[previous.status] || 0) - 1;
            if (remaining > 0)
                counts[previous.status] = remaining;
            else
                delete counts[previous.status];
        }
        if (isException(row)) {
            const counts = dayCounts(index, row.at).exceptions;
            counts[row.status] = (counts[row.status] || 0) + 1;
        }
    }
}
// ---- 明细清理 ----
/** 从原始接收时间起算，更新快照或进程重启均不延长隐私保留期。 */
function expiresAt(row) {
    return row.at + (row.status === 'skipped' ? DAY : 3 * DAY);
}
/** 先删过期明细，再按接收顺序满足数量和容量两个上限。返回是否需要压缩分段。 */
function maintainTraceIndex(index, now, maxRecords, maxBytes) {
    index.meta.daily = retainTraceDays(index.meta.daily, now);
    const manifestBytes = Buffer.byteLength(JSON.stringify(index.meta));
    if (now < index.expires && index.rows.size <= maxRecords && index.bytes + manifestBytes <= maxBytes)
        return false;
    index.expires = Infinity;
    const before = index.rows.size;
    // 仅在有可能触及容量时计算分段清单；正常翻页只需检查时限。
    const partCounts = index.bytes + manifestBytes + 8 > maxBytes ? new Map() : undefined;
    let liveBytes = partCounts ? Buffer.byteLength(JSON.stringify({ ...index.meta, parts: [], removed: index.meta.removed + before })) : 0;
    for (const row of index.rows.values()) {
        const expiry = expiresAt(row);
        if (now >= expiry) {
            index.rows.delete(row.id);
            index.dirty.add(row.part);
            continue;
        }
        index.expires = Math.min(index.expires, expiry);
        if (!partCounts)
            continue;
        const count = partCounts.get(row.part) || 0;
        if (!count)
            liveBytes += Buffer.byteLength(JSON.stringify(row.part)) + 1;
        partCounts.set(row.part, count + 1);
        liveBytes += row.length + 1;
    }
    // 只计算仍在索引中的字节。旧快照会在压缩时消失，不能据此误删新记录。
    if (index.rows.size > maxRecords || liveBytes > maxBytes) {
        const oldest = [...index.rows.values()].sort((a, b) => a.at - b.at);
        for (const row of oldest) {
            if (index.rows.size <= maxRecords && liveBytes <= maxBytes)
                break;
            index.rows.delete(row.id);
            index.dirty.add(row.part);
            if (!partCounts)
                continue;
            const count = partCounts.get(row.part) - 1;
            if (!count)
                liveBytes -= Buffer.byteLength(JSON.stringify(row.part)) + 1;
            partCounts.set(row.part, count);
            liveBytes -= row.length + 1;
        }
    }
    index.meta.removed += before - index.rows.size;
    return index.dirty.size > 0;
}
