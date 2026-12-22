"use strict";
/**
 * MODULE: Agent 工具配置。
 * 职责: 读写工具开关、按渠道暴露策略、工作区根目录。
 * 边界: 不执行工具、不调用 AI API。
 * 状态: configCache (object|null)。
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { TOOL_CONFIG_FILE } = require('../core/constants');
// 临时停用一次性提醒接口。显式开启后仍受各渠道工具开关控制，不改已有任务及调度器。
const REMINDER_API_ENABLED = process.env.DONGXUELIAN_REMINDER_API_ENABLED === '1';
const REMINDER_TOOL_NAMES = new Set(['create_reminder', 'list_reminders', 'cancel_reminder']);
const KNOWN_CHANNELS = new Set(['qq', 'dashboard']);
const MAX_TOOL_CONFIG_BYTES = 512 * 1024;
const DEFAULT_CONFIG = Object.freeze({
    version: 2,
    channels: {
        qq: {
            enabled: true,
            tools: {
                get_current_time: true,
                calculate: true,
                web_search: true,
                web_fetch: true,
                read_agent_skill: true,
                read_file: false,
                list_files: false,
                find_files: false,
                write_file: false,
                edit_file: false,
                execute_shell: false,
                browser_action: false,
                append_file: false,
                grep_search: false,
                execute_javascript: false,
                send_file_to_user: false,
                create_uploaded_file_variant: true,
                get_token_usage: true,
                set_user_timezone: false,
                query_logs: false,
                create_reminder: true,
                list_reminders: true,
                cancel_reminder: true,
                create_scheduled_task: true,
                list_scheduled_tasks: true,
                get_scheduled_task: true,
                pause_scheduled_task: true,
                resume_scheduled_task: true,
                delete_scheduled_task: true,
                run_scheduled_task_now: true,
                create_plan: true,
                update_task_status: true,
                check_plan_status: true,
                finish_plan: true,
                abandon_plan: true,
                read_image_history: true,
                analyze_historical_image: true,
                read_group_context: true,
                remember_memory: false,
                search_memory: false,
                forget_memory: false,
                list_memory: false,
                analyze_file: true,
            },
        },
        dashboard: {
            enabled: true,
            tools: {
                get_current_time: true,
                calculate: true,
                web_search: true,
                web_fetch: true,
                read_agent_skill: true,
                read_file: true,
                list_files: true,
                find_files: true,
                write_file: true,
                edit_file: true,
                execute_shell: true,
                browser_action: true,
                append_file: true,
                grep_search: true,
                execute_javascript: true,
                send_file_to_user: false,
                create_uploaded_file_variant: false,
                get_token_usage: true,
                set_user_timezone: true,
                query_logs: true,
                create_reminder: true,
                list_reminders: true,
                cancel_reminder: true,
                create_scheduled_task: true,
                list_scheduled_tasks: true,
                get_scheduled_task: true,
                pause_scheduled_task: true,
                resume_scheduled_task: true,
                delete_scheduled_task: true,
                run_scheduled_task_now: true,
                create_plan: true,
                update_task_status: true,
                check_plan_status: true,
                finish_plan: true,
                abandon_plan: true,
                read_image_history: true,
                analyze_historical_image: true,
                read_group_context: true,
                remember_memory: true,
                search_memory: true,
                forget_memory: true,
                list_memory: true,
                analyze_file: true,
            },
        },
    },
    dangerousPolicy: 'confirm',
    autoRoute: {
        qq: { enabled: false },
        dashboard: { enabled: false },
    },
    enabledSkills: [],
    persona: {
        dashboardPersona: '',
        qqInheritChatPersona: true,
    },
    readFileRoots: [],
    queue: {
        maxGlobal: 3,
        maxPerChannel: 3,
        maxPendingPerUser: 1,
        timeoutMs: 90000,
    },
    planMode: {
        enabled: true,
        autoCreate: false,
    },
    push: {
        enabled: false,
        dailyLimit: 5,
    },
    cron: {
        enabled: false,
        onceEnabled: true,
    },
    memory: {
        enabled: true,
        adminOnly: true,
    },
    mcp: {
        enabled: false,
        allowWriteWorkspace: false,
        allowRunLocal: false,
        exposeDangerousActions: false,
    },
});
let configCache = null;
function clone(value) {
    return JSON.parse(JSON.stringify(value));
}
function isConfigRecord(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}
function normalizeToolMap(value, defaults) {
    const result = { ...defaults };
    if (!isConfigRecord(value))
        return result;
    for (const [name, enabled] of Object.entries(value)) {
        if (enabled === undefined)
            continue;
        result[name] = !!enabled;
    }
    return result;
}
function normalizeChannelConfig(value, defaults) {
    const src = isConfigRecord(value) ? value : {};
    return {
        enabled: src.enabled === undefined ? defaults.enabled : !!src.enabled,
        tools: normalizeToolMap(src.tools, defaults.tools),
    };
}
function normalizeRoot(root) {
    const value = String(root || '').trim();
    if (!value)
        return '';
    return path.resolve(value);
}
function normalizeConfig(raw = {}) {
    const source = isConfigRecord(raw) ? raw : {};
    const sourceVersion = Number(source.version || 0);
    const defaults = clone(DEFAULT_CONFIG);
    const channels = {
        qq: normalizeChannelConfig(source.channels?.qq, defaults.channels.qq),
        dashboard: normalizeChannelConfig(source.channels?.dashboard, defaults.channels.dashboard),
    };
    if (!Number.isFinite(sourceVersion) || sourceVersion < 2) {
        channels.qq.tools.web_fetch = true;
        channels.dashboard.tools.web_fetch = true;
    }
    const dangerousPolicy = ['auto', 'confirm', 'block'].includes(String(source.dangerousPolicy || '')) ? String(source.dangerousPolicy || '') : defaults.dangerousPolicy;
    const readFileRoots = Array.isArray(source.readFileRoots)
        ? source.readFileRoots.map(normalizeRoot).filter(Boolean).slice(0, 16)
        : defaults.readFileRoots;
    const autoRoute = {
        qq: { enabled: source.autoRoute?.qq?.enabled === undefined ? defaults.autoRoute.qq.enabled : !!source.autoRoute.qq.enabled },
        dashboard: { enabled: source.autoRoute?.dashboard?.enabled === undefined ? defaults.autoRoute.dashboard.enabled : !!source.autoRoute.dashboard.enabled },
    };
    const enabledSkills = Array.isArray(source.enabledSkills)
        ? source.enabledSkills.map(item => String(item || '').trim()).filter(Boolean).slice(0, 32)
        : defaults.enabledSkills;
    const persona = normalizePersonaConfig(source.persona, defaults.persona);
    const queue = normalizeQueueConfig(source.queue, defaults.queue);
    const planMode = normalizePlanModeConfig(source.planMode, defaults.planMode);
    const push = normalizePushConfig(source.push, defaults.push);
    const cron = {
        enabled: source.cron?.enabled === undefined ? defaults.cron.enabled : !!source.cron.enabled,
        onceEnabled: source.cron?.onceEnabled === undefined ? defaults.cron.onceEnabled : !!source.cron.onceEnabled,
    };
    const memory = {
        enabled: source.memory?.enabled === undefined ? defaults.memory.enabled : !!source.memory.enabled,
        adminOnly: source.memory?.adminOnly === undefined ? defaults.memory.adminOnly : !!source.memory.adminOnly,
    };
    const mcp = normalizeMcpConfig(source.mcp, defaults.mcp);
    return { version: 2, channels, dangerousPolicy, autoRoute, enabledSkills, persona, readFileRoots, queue, planMode, push, cron, memory, mcp };
}
function normalizeInteger(value, min, max, fallback) {
    const number = parseInt(value, 10);
    if (!Number.isFinite(number))
        return fallback;
    return Math.max(min, Math.min(max, number));
}
function normalizeQueueConfig(value, defaults) {
    const src = isConfigRecord(value) ? value : {};
    return {
        maxGlobal: normalizeInteger(src.maxGlobal, 1, 12, defaults.maxGlobal),
        maxPerChannel: normalizeInteger(src.maxPerChannel, 1, 20, defaults.maxPerChannel),
        maxPendingPerUser: normalizeInteger(src.maxPendingPerUser, 0, 10, defaults.maxPendingPerUser),
        timeoutMs: normalizeInteger(src.timeoutMs, 5000, 10 * 60 * 1000, defaults.timeoutMs),
    };
}
function normalizePersonaConfig(value, defaults) {
    const src = isConfigRecord(value) ? value : {};
    return {
        dashboardPersona: String(src.dashboardPersona || defaults.dashboardPersona || '').trim().slice(0, 120),
        qqInheritChatPersona: src.qqInheritChatPersona === undefined ? defaults.qqInheritChatPersona !== false : !!src.qqInheritChatPersona,
    };
}
function normalizePlanModeConfig(value, defaults) {
    const src = isConfigRecord(value) ? value : {};
    return {
        enabled: src.enabled === undefined ? defaults.enabled : !!src.enabled,
        autoCreate: src.autoCreate === undefined ? defaults.autoCreate : !!src.autoCreate,
    };
}
function normalizePushConfig(value, defaults) {
    const src = isConfigRecord(value) ? value : {};
    return {
        enabled: src.enabled === undefined ? defaults.enabled : !!src.enabled,
        dailyLimit: normalizeInteger(src.dailyLimit, 0, 100, defaults.dailyLimit),
    };
}
function normalizeMcpConfig(value, defaults) {
    const src = isConfigRecord(value) ? value : {};
    return {
        enabled: src.enabled === undefined ? defaults.enabled : !!src.enabled,
        allowWriteWorkspace: src.allowWriteWorkspace === undefined ? defaults.allowWriteWorkspace : !!src.allowWriteWorkspace,
        allowRunLocal: src.allowRunLocal === undefined ? defaults.allowRunLocal : !!src.allowRunLocal,
        exposeDangerousActions: src.exposeDangerousActions === undefined ? defaults.exposeDangerousActions : !!src.exposeDangerousActions,
    };
}
function readConfigFile() {
    try {
        const stat = fs.statSync(TOOL_CONFIG_FILE);
        if (!stat.isFile() || stat.size > MAX_TOOL_CONFIG_BYTES)
            return null;
        const text = fs.readFileSync(TOOL_CONFIG_FILE, 'utf8').replace(/\uFEFF/g, '');
        return JSON.parse(text);
    }
    catch {
        return null;
    }
}
function getAgentConfig(force = false) {
    if (!force && configCache)
        return clone(configCache);
    configCache = normalizeConfig(readConfigFile() || DEFAULT_CONFIG);
    return clone(configCache);
}
async function saveAgentConfig(nextConfig) {
    const normalized = normalizeConfig(nextConfig);
    await fsp.mkdir(path.dirname(TOOL_CONFIG_FILE), { recursive: true });
    await fsp.writeFile(TOOL_CONFIG_FILE, JSON.stringify(normalized, null, 2), 'utf8');
    configCache = normalized;
    return clone(normalized);
}
async function patchAgentConfig(patch = {}) {
    const current = getAgentConfig();
    const merged = {
        ...current,
        ...patch,
        channels: {
            ...current.channels,
            ...(patch.channels || {}),
        },
        persona: {
            ...current.persona,
            ...(patch.persona || {}),
        },
        mcp: {
            ...current.mcp,
            ...(patch.mcp || {}),
        },
    };
    return saveAgentConfig(merged);
}
async function setChannelEnabled(channel, enabled) {
    if (!KNOWN_CHANNELS.has(channel))
        throw new Error(`未知渠道：${channel}`);
    const current = getAgentConfig();
    current.channels[channel].enabled = !!enabled;
    return saveAgentConfig(current);
}
async function setToolEnabled(channel, toolName, enabled) {
    if (!KNOWN_CHANNELS.has(channel))
        throw new Error(`未知渠道：${channel}`);
    const current = getAgentConfig();
    current.channels[channel].tools[String(toolName)] = !!enabled;
    return saveAgentConfig(current);
}
function isChannelEnabled(channel) {
    const config = getAgentConfig();
    return !!(config.channels[channel] && config.channels[channel].enabled);
}
function isToolEnabled(channel, toolName) {
    if (!REMINDER_API_ENABLED && REMINDER_TOOL_NAMES.has(toolName))
        return false;
    const config = getAgentConfig();
    const channelConfig = config.channels[channel];
    if (!channelConfig || !channelConfig.enabled)
        return false;
    return !!channelConfig.tools[toolName];
}
function getReadFileRoots() {
    return getAgentConfig().readFileRoots.map(normalizeRoot).filter(Boolean);
}
function getDangerousPolicy() {
    return getAgentConfig().dangerousPolicy;
}
function isAutoRouteEnabled(channel = 'qq') {
    const config = getAgentConfig();
    return !!(config.autoRoute && config.autoRoute[channel] && config.autoRoute[channel].enabled);
}
function getEnabledSkills() {
    return getAgentConfig().enabledSkills.slice();
}
function getAgentPersonaConfig() {
    return getAgentConfig().persona;
}
function resetAgentConfigCache() {
    configCache = null;
}
module.exports = {
    REMINDER_API_ENABLED,
    DEFAULT_CONFIG,
    getAgentConfig,
    saveAgentConfig,
    patchAgentConfig,
    setChannelEnabled,
    setToolEnabled,
    isChannelEnabled,
    isToolEnabled,
    getReadFileRoots,
    getDangerousPolicy,
    isAutoRouteEnabled,
    getEnabledSkills,
    getAgentPersonaConfig,
    resetAgentConfigCache,
};
