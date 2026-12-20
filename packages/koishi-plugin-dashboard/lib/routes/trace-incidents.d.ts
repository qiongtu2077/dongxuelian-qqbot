import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DeviceIdentity } from '../trace-receipts';
declare function read(req: IncomingMessage, res: ServerResponse, path: string, url: URL): Promise<void>;
declare function acknowledge(req: IncomingMessage, res: ServerResponse): void;
type Identify = (req: IncomingMessage) => DeviceIdentity | null;
export declare function reminderRoutes(identify: Identify): {
    'GET /dashboard/api/message-trace/reminders': (req: IncomingMessage, res: ServerResponse) => Promise<void>;
    'POST /dashboard/api/message-trace/reminders/confirm': (req: IncomingMessage, res: ServerResponse) => void;
};
export declare const routes: {
    'GET /dashboard/api/message-trace/reminders': (req: IncomingMessage, res: ServerResponse) => Promise<void>;
    'POST /dashboard/api/message-trace/reminders/confirm': (req: IncomingMessage, res: ServerResponse) => void;
    'GET /dashboard/api/message-trace/activity': typeof read;
    'GET /dashboard/api/message-trace/incidents': typeof read;
    'GET /dashboard/api/message-trace/incident': typeof read;
    'POST /dashboard/api/message-trace/known': typeof acknowledge;
};
export {};
