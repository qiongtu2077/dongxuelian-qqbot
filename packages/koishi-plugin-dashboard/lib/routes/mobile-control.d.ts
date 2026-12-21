/** 设备控制。只允许受管服务和已知配置，历史回执不记录请求体、口令或真实账号。 */
import type { IncomingMessage, ServerResponse } from 'node:http';
/** 同一秒的客户端共享样本。 */
export declare function hostCpu(): {
    percent: number | null;
    sampledAt: number;
};
/** 状态证据过期后不继续显示在线。机器人的当前进程必须仍存在。 */
export declare function connectionEvidence(now: number): {
    masked: string;
    adapter: string;
    account: string;
    uptimeMs: null;
} | {
    masked: any;
    adapter: any;
    account: any;
    uptimeMs: number;
};
/** 每次读取或收齐写入正文后重新检查设备和管理员权限。 */
declare function control(req: IncomingMessage, res: ServerResponse, _path: string, url: URL): void;
export declare const routes: {
    'GET /dashboard/api/mobile/control': typeof control;
    'POST /dashboard/api/mobile/control': typeof control;
};
export {};
