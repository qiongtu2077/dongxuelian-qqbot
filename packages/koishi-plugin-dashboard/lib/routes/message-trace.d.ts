/**
 * MODULE: 消息追踪的管理员开关。
 * 职责: 校验追踪与全局预览设置，在共享数据目录原子替换配置。
 * 边界: 不读取消息内容，不把预览确认标志写入文件。
 * 状态: 每次通过机器人公开契约读取，控制台不缓存配置。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
/** 返回两个独立开关和全局预览说明，缺失配置使用机器人默认值。 */
declare function getConfig(req: IncomingMessage, res: ServerResponse): void;
/** 完整校验两个开关，只在预览从关闭变为开启时要求明确确认。 */
declare function putConfig(req: IncomingMessage, res: ServerResponse): void;
export declare const routes: {
    'GET /dashboard/api/message-trace/config': typeof getConfig;
    'PUT /dashboard/api/message-trace/config': typeof putConfig;
    'GET /dashboard/api/message-trace/reminders': (req: IncomingMessage, res: ServerResponse) => Promise<void>;
    'POST /dashboard/api/message-trace/reminders/confirm': (req: IncomingMessage, res: ServerResponse) => void;
    'GET /dashboard/api/message-trace/activity': (req: IncomingMessage, res: ServerResponse, path: string, url: URL) => Promise<void>;
    'GET /dashboard/api/message-trace/incidents': (req: IncomingMessage, res: ServerResponse, path: string, url: URL) => Promise<void>;
    'GET /dashboard/api/message-trace/incident': (req: IncomingMessage, res: ServerResponse, path: string, url: URL) => Promise<void>;
    'POST /dashboard/api/message-trace/known': (req: IncomingMessage, res: ServerResponse) => void;
    'GET /dashboard/api/message-trace/list': (req: IncomingMessage, res: ServerResponse, pathname: string, url: URL) => Promise<void>;
    'GET /dashboard/api/message-trace/detail': (req: IncomingMessage, res: ServerResponse, pathname: string, url: URL) => Promise<void>;
    'GET /dashboard/api/message-trace/copy': (req: IncomingMessage, res: ServerResponse, pathname: string, url: URL) => Promise<void>;
    'GET /dashboard/api/message-trace/today': (req: IncomingMessage, res: ServerResponse, pathname: string, url: URL) => Promise<void>;
};
export {};
