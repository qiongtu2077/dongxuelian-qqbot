/** 阻止处理追踪文件、目录内任意文件以及包含追踪数据的整棵目录。 */
export declare function touchesMessageTrace(target: string): boolean;
/** 仅列出现有的保护项，外置数据根用环境变量名指代。 */
export declare function protectedTraceEntries(): {
    path: string;
    action: "keep";
    reason: string;
}[];
