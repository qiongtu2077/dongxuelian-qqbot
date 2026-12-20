import type { RequestListener, IncomingMessage, ServerResponse } from 'node:http';
export declare function authorizePublicEntry(req: IncomingMessage, res: ServerResponse): boolean;
export declare function createMobileListener(handler: RequestListener): import("node:https").Server<typeof IncomingMessage, typeof ServerResponse>;
export declare function startMobileListener(handler: RequestListener): import("node:https").Server<typeof IncomingMessage, typeof ServerResponse> | undefined;
