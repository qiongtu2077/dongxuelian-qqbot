declare function isPathSafe(targetPath: string, baseDir: string): boolean;
declare function validateSkillName(name: unknown): boolean;
declare function ensureDir(dir: string): Promise<void>;
declare function removeDir(dir: string): Promise<void>;
declare const _default: {
    SKILL_POOL_DIR: string;
    WORKSPACE_DIR: string;
    isPathSafe: typeof isPathSafe;
    validateSkillName: typeof validateSkillName;
    ensureDir: typeof ensureDir;
    removeDir: typeof removeDir;
};
export = _default;
