"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.routes = void 0;
const node_fs_1 = require("node:fs");
const node_crypto_1 = require("node:crypto");
const trace_query_1 = require("./trace-query");
const trace_incidents_1 = require("./trace-incidents");
const node_path_1 = require("node:path");
const management_runtime_1 = require("koishi-plugin-dongxuelian-ai/lib/public/management-runtime");
const { requireAdmin } = require('../auth');
const { DATA_DIR } = require('../paths');
const { collectBody, json } = require('../utils');
const { TRACE_CONFIG_FILE, readMessageTraceConfig, isMessageTraceConfig } = (0, management_runtime_1.loadManagementModule)('diagnostics.messageTraceConfig');
const previewNotice = '开启后，所有已授权设备都能看到脱敏后的消息预览，请确认已了解此范围。';
const configFile = (0, node_path_1.join)(DATA_DIR, TRACE_CONFIG_FILE);
// --- 共享配置 --- //
/** 读取异常时只向管理员报告安全状态，不把文件内容或路径发给客户端。 */
function readConfig() {
    try {
        return readMessageTraceConfig(DATA_DIR);
    }
    catch {
        return null;
    }
}
/** 同目录替换，避免先删旧文件使机器人在间隙误读为默认开启。 */
function saveConfig(config) {
    (0, node_fs_1.mkdirSync)(DATA_DIR, { recursive: true });
    const temporary = configFile + '.' + (0, node_crypto_1.randomUUID)() + '.tmp';
    try {
        (0, node_fs_1.writeFileSync)(temporary, JSON.stringify(config) + '\n', { flag: 'wx', mode: 0o600 });
        (0, node_fs_1.renameSync)(temporary, configFile);
    }
    finally {
        (0, node_fs_1.rmSync)(temporary, { force: true });
    }
}
// --- 管理员接口 --- //
/** 返回两个独立开关和全局预览说明，缺失配置使用机器人默认值。 */
function getConfig(req, res) {
    if (!requireAdmin(req, res))
        return;
    const config = readConfig();
    if (!config)
        return json(res, {
            ok: false, config: { enabled: false, preview: false }, previewNotice,
            message: '追踪配置无法读取或格式错误，已按关闭处理，请检查后重新保存。',
        }, 500);
    json(res, { ok: true, config, previewNotice });
}
/** 完整校验两个开关，只在预览从关闭变为开启时要求明确确认。 */
function putConfig(req, res) {
    if (!requireAdmin(req, res, 'verified'))
        return;
    collectBody(req, res, text => {
        if (!requireAdmin(req, res, 'verified'))
            return;
        let body;
        try {
            body = JSON.parse(text);
        }
        catch {
            return json(res, { ok: false, message: '请求必须是有效 JSON' }, 400);
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return json(res, { ok: false, message: '请提供完整的追踪设置' }, 400);
        }
        const { confirmPreview, ...config } = body;
        if (!isMessageTraceConfig(config) || (confirmPreview !== undefined && typeof confirmPreview !== 'boolean')) {
            return json(res, { ok: false, message: '仅接受布尔类型的追踪、预览及可选确认开关' }, 400);
        }
        if (config.preview && !readConfig()?.preview && confirmPreview !== true) {
            return json(res, { ok: false, code: 'PREVIEW_CONFIRMATION_REQUIRED', previewNotice, message: previewNotice }, 400);
        }
        const { recordRuntime } = (0, management_runtime_1.loadManagementModule)('diagnostics.runtimeEvents');
        try {
            saveConfig(config);
        }
        catch {
            recordRuntime('config.failed', 'trace');
            return json(res, { ok: false, message: '追踪设置保存失败，请检查数据目录权限及可用空间。' }, 500);
        }
        recordRuntime('config.saved', 'trace');
        json(res, { ok: true, config, previewNotice });
    }, { maxBytes: 1024 });
}
exports.routes = {
    ...trace_query_1.routes,
    ...trace_incidents_1.routes,
    'GET /dashboard/api/message-trace/config': getConfig,
    'PUT /dashboard/api/message-trace/config': putConfig,
};
