"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.JM_MAX_ACCOUNTS = exports.JM_ACCOUNT_PATTERN = exports.JM_ALLOWLIST_FILE_NAME = void 0;
exports.resolveJmDataDir = resolveJmDataDir;
exports.getJmAllowlistFile = getJmAllowlistFile;
exports.validateJmAccounts = validateJmAccounts;
exports.readJmExtraAccounts = readJmExtraAccounts;
exports.isJmExtractionAllowed = isJmExtractionAllowed;
/**
 * MODULE: 私聊提取 JM 的允许账号名单。
 * 职责: 读取控制台维护的允许账号，判断私聊用户能否触发提取。
 * 边界: 不下载、不发送、不改写名单文件；名单缺失或损坏时拒绝所有用户。
 * 状态: 按文件指纹缓存已校验名单，控制台写入后下一次检查生效。
 */
const fs = require('fs');
const path = require('path');
exports.JM_ALLOWLIST_FILE_NAME = 'jm-private-allowlist.json';
exports.JM_ACCOUNT_PATTERN = /^[1-9]\d{4,11}$/;
exports.JM_MAX_ACCOUNTS = 200;
const MAX_ALLOWLIST_BYTES = 64 * 1024;
let allowlistCache = { fingerprint: '', accounts: [] };
// 与本插件其余数据文件使用同一套运行时数据目录规则。
function resolveJmDataDir() {
    const configured = String(process.env.DONGXUELIAN_AI_DATA_DIR || '').trim();
    if (configured)
        return path.resolve(configured);
    const koishiDir = String(process.env.KOISHI_DIR || process.env.KOISHI_APP_DIR || '').trim();
    if (koishiDir)
        return path.resolve(koishiDir, 'data');
    return path.resolve(process.cwd(), 'data');
}
// 每次读取时解析路径，测试或环境变量变化后无需重新加载模块。
function getJmAllowlistFile() {
    return path.join(resolveJmDataDir(), exports.JM_ALLOWLIST_FILE_NAME);
}
// 校验名单文件内容，拒绝损坏数据、非法 QQ 号和超出上限的列表。
function validateJmAccounts(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('JM 允许账号配置格式无效');
    const record = value;
    if (record.version !== 1 || !Array.isArray(record.accounts))
        throw new Error('JM 允许账号配置格式无效');
    if (record.accounts.length > exports.JM_MAX_ACCOUNTS)
        throw new Error('JM 允许账号数量超过上限');
    const accounts = [];
    for (const item of record.accounts) {
        if (typeof item !== 'string' || !exports.JM_ACCOUNT_PATTERN.test(item))
            throw new Error('JM 允许账号包含无效 QQ 号');
        if (!accounts.includes(item))
            accounts.push(item);
    }
    return accounts;
}
// 返回控制台维护的允许账号副本；文件不存在时视为空名单。
function readJmExtraAccounts() {
    const filePath = getJmAllowlistFile();
    let stat;
    try {
        stat = fs.statSync(filePath);
    }
    catch (error) {
        if (error.code !== 'ENOENT')
            throw error;
        allowlistCache = { fingerprint: '', accounts: [] };
        return [];
    }
    if (!stat.isFile() || stat.size > MAX_ALLOWLIST_BYTES)
        throw new Error('JM 允许账号配置文件无效或过大');
    const fingerprint = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
    if (fingerprint !== allowlistCache.fingerprint) {
        allowlistCache = { fingerprint, accounts: validateJmAccounts(JSON.parse(fs.readFileSync(filePath, 'utf8'))) };
    }
    return [...allowlistCache.accounts];
}
// 只有名单中的账号可以触发；名单读取失败时一律拒绝。
function isJmExtractionAllowed(userId) {
    const id = String(userId ?? '');
    if (!exports.JM_ACCOUNT_PATTERN.test(id))
        return false;
    return readJmExtraAccounts().includes(id);
}
