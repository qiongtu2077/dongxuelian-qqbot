"use strict";
/**
 * MODULE: 基础数值与错误文本转换。
 * 职责: 统一配置取值边界和异常文本的转换规则。
 * 边界: 不读取环境变量或文件，不依赖业务模块，无共享状态。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.clampNumber = clampNumber;
exports.parseBoundedInteger = parseBoundedInteger;
exports.stringifyError = stringifyError;
// --- 数值范围 --- //
// 允许小数，无法转换的输入原样使用调用方给定的默认值。
function clampNumber(value, fallback, min, max) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed))
        return fallback;
    return Math.max(min, Math.min(max, parsed));
}
// 保留环境变量的十进制整数前缀解析规则，例如 15ms 按 15 处理。
function parseBoundedInteger(value, fallback, min, max) {
    return clampNumber(parseInt(String(value), 10), fallback, min, max);
}
// --- 错误文本 --- //
// Error 只取消息，其余抛出值按原值转成字符串，空值策略由调用处决定。
function stringifyError(error) {
    return error instanceof Error ? error.message : String(error);
}
