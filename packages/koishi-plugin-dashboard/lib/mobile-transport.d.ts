import type { IncomingMessage } from 'node:http';
export declare function onMobileRevoked(deviceId: string, stop: () => void): () => void;
export declare function signalMobileRevoked(deviceId: string): void;
export declare function markMobileRequest(req: IncomingMessage): void;
export declare function isMobileRequest(req: IncomingMessage): boolean;
export declare function dashboardRequestToken(req: IncomingMessage): string;
