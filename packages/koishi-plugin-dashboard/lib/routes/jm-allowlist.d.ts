/** 私聊提取 JM 的允许账号管理：管理员鉴权，写入与 bot 共享的数据文件并原子提交。 */
import type { IncomingMessage, ServerResponse } from 'http';
export declare const JM_ALLOWLIST_FILE_NAME = "jm-private-allowlist.json";
export declare const JM_ACCOUNT_PATTERN: RegExp;
export declare const JM_MAX_ACCOUNTS = 200;
declare function handleGetAllowlist(req: IncomingMessage, res: ServerResponse): void;
declare function handleManageAllowlist(req: IncomingMessage, res: ServerResponse): void;
export declare const routes: {
    'GET /dashboard/api/jm-allowlist': typeof handleGetAllowlist;
    'POST /dashboard/api/jm-allowlist': typeof handleManageAllowlist;
    'DELETE /dashboard/api/jm-allowlist': typeof handleManageAllowlist;
};
export {};
