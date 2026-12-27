"use strict";
/**
 * MODULE: Skill 文件存储。
 * 职责: 确定技能目录、校验名称和路径，管理目录的创建与清理。
 * 边界: 不执行扫描、不管理 manifest。
 * 状态: 无。
 */
const fsp = require('fs/promises');
const path = require('path');
const { DATA_DIR } = require('../../core/constants');
const SKILL_POOL_DIR = path.join(DATA_DIR, 'skill-pool');
const WORKSPACE_DIR = path.join(DATA_DIR, 'ai-skills', 'workspace');
// --- 名称与目录边界 --- //
// 只接受基目录本身或它的子路径。
function isPathSafe(targetPath, baseDir) {
    const resolved = path.resolve(targetPath);
    const base = path.resolve(baseDir);
    return resolved.startsWith(base + path.sep) || resolved === base;
}
// 验证技能名可以作为一个独立的目录名使用。
function validateSkillName(name) {
    if (!name || typeof name !== 'string')
        return false;
    if (name.length > 100)
        return false;
    if (/[\/\\:*?"<>|]/.test(name))
        return false;
    if (name.startsWith('.') || name.includes('..'))
        return false;
    return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name);
}
// --- 目录操作 --- //
// 递归创建技能存储目录。
async function ensureDir(dir) {
    await fsp.mkdir(dir, { recursive: true });
}
// 清理安装或下载产生的临时目录，清理失败不覆盖原操作的结果。
async function removeDir(dir) {
    try {
        await fsp.rm(dir, { recursive: true, force: true });
    }
    catch {
        /* non-critical: directory removal is best-effort for cleanup paths */
    }
}
module.exports = {
    SKILL_POOL_DIR,
    WORKSPACE_DIR,
    isPathSafe,
    validateSkillName,
    ensureDir,
    removeDir,
};
