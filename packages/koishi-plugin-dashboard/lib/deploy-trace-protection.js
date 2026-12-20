"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.touchesMessageTrace = touchesMessageTrace;
exports.protectedTraceEntries = protectedTraceEntries;
/**
 * MODULE: 本地部署的消息追踪路径保护。
 * 职责: 识别追踪目录、配置及其实际指向，供覆盖、备份与清理共用。
 * 边界: 不读取追踪正文，不向预览暴露项目外数据路径。
 * 状态: 进程启动时确定数据根，检查时读取文件系统现状。
 */
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const management_runtime_1 = require("koishi-plugin-dongxuelian-ai/lib/public/management-runtime");
const { DATA_DIR, KOISHI_DIR, toProjectRel } = require('./paths');
const { isInsidePath } = require('./utils');
const { TRACE_CONFIG_FILE } = (0, management_runtime_1.loadManagementModule)('diagnostics.messageTraceConfig');
// 切换自定义根后，旧清单仍可能引用默认目录中的历史记录。
const roots = [...new Set([DATA_DIR, (0, node_path_1.join)(KOISHI_DIR, 'data')])];
const tracePaths = roots.flatMap(root => [(0, node_path_1.join)(root, 'message-trace'), (0, node_path_1.join)(root, TRACE_CONFIG_FILE), (0, node_path_1.join)(root, 'lianboard-devices')]);
/** 新文件可能经已有的目录链接写进追踪区，使用最近的真实父目录计算目标。 */
function physicalPath(file) {
    let ancestor = file;
    const names = [];
    while (!(0, node_fs_1.existsSync)(ancestor)) {
        const parent = (0, node_path_1.dirname)(ancestor);
        if (parent === ancestor)
            return file;
        names.unshift((0, node_path_1.basename)(ancestor));
        ancestor = parent;
    }
    return (0, node_path_1.join)((0, node_fs_1.realpathSync)(ancestor), ...names);
}
/** 阻止处理追踪文件、目录内任意文件以及包含追踪数据的整棵目录。 */
function touchesMessageTrace(target) {
    const actual = physicalPath(target);
    return tracePaths.some(file => {
        if (isInsidePath(file, target) || isInsidePath(target, file))
            return true;
        const source = physicalPath(file);
        return isInsidePath(source, actual) || isInsidePath(actual, source);
    });
}
/** 仅列出现有的保护项，外置数据根用环境变量名指代。 */
function protectedTraceEntries() {
    return tracePaths.filter(file => (0, node_fs_1.existsSync)(file)).map(file => ({
        path: isInsidePath(KOISHI_DIR, file) ? toProjectRel(file) : 'DONGXUELIAN_AI_DATA_DIR/' + (0, node_path_1.basename)(file),
        action: 'keep',
        reason: '消息追踪、证书及设备授权不参与部署覆盖、备份或清理',
    }));
}
