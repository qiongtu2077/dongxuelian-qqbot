"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TRACE_CONFIG_FILE = void 0;
exports.isMessageTraceConfig = isMessageTraceConfig;
exports.readMessageTraceConfig = readMessageTraceConfig;
/**
 * MODULE: 消息追踪总开关与预览的共享文件契约。
 * 仅解析明确的布尔配置。无配置沿用默认值，损坏时由调用方停采并报告。
 */
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const { DATA_DIR } = require('../../core/constants');
exports.TRACE_CONFIG_FILE = 'message-trace-config.json';
// 只接受持久化的两个字段，管理员确认标志不得落盘。
function isMessageTraceConfig(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const config = value;
    return Object.keys(config).length === 2 && typeof config.enabled === 'boolean' && typeof config.preview === 'boolean';
}
// 仅在加载和文件变更时读取小配置，不在消息处理循环内读盘。
function readMessageTraceConfig(dataDir = DATA_DIR) {
    const file = (0, node_path_1.join)(dataDir, exports.TRACE_CONFIG_FILE);
    const stat = (0, node_fs_1.statSync)(file, { throwIfNoEntry: false });
    if (!stat)
        return { enabled: true, preview: false };
    if (!stat.isFile() || stat.size > 4096)
        throw new Error('追踪配置文件无效或过大');
    const config = JSON.parse((0, node_fs_1.readFileSync)(file, 'utf8'));
    if (!isMessageTraceConfig(config))
        throw new Error('追踪配置格式错误');
    return config;
}
