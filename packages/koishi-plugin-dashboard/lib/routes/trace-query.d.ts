import type { IncomingMessage, ServerResponse } from 'node:http';
export declare function timeRange(params: URLSearchParams, now: number): {
    from: number;
    to: number;
    snapshot: number;
};
declare function getTrace(req: IncomingMessage, res: ServerResponse, pathname: string, url: URL): Promise<void>;
export declare const routes: {
    'GET /dashboard/api/message-trace/list': typeof getTrace;
    'GET /dashboard/api/message-trace/detail': typeof getTrace;
    'GET /dashboard/api/message-trace/copy': typeof getTrace;
    'GET /dashboard/api/message-trace/today': typeof getTrace;
};
export {};
