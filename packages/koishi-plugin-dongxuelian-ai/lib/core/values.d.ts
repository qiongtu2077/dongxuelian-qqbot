/**
 * MODULE: 基础数值与错误文本转换。
 * 职责: 统一配置取值边界和异常文本的转换规则。
 * 边界: 不读取环境变量或文件，不依赖业务模块，无共享状态。
 */
export declare function clampNumber(value: unknown, fallback: number, min: number, max: number): number;
export declare function parseBoundedInteger(value: unknown, fallback: number, min: number, max: number): number;
export declare function stringifyError(error: unknown): string;
