export declare const MOBILE_ROOT: string;
export interface MobileDevice {
    id: string;
    key: string;
    name: string;
    boundAt: number;
    lastSeen: number;
    source: string;
    version: string;
    revokedAt?: number;
    legacy?: string;
}
export interface Pairing {
    id: string;
    hash: string;
    createdAt: number;
    expiresAt: number;
    deviceId?: string;
    keyHash?: string;
    cancelled?: boolean;
    legacy?: string;
}
export interface MobileSession {
    hash: string;
    deviceId: string;
    expiresAt: number;
    adminUntil: number;
    adminStamp?: string;
    tools?: true;
}
export interface LoginAudit {
    at: number;
    source: string;
    event: string;
    deviceId?: string;
    actorId?: string;
    ok: boolean;
}
export interface Failure {
    first: number;
    count: number;
    until: number;
}
export declare const controlActions: readonly ["start", "stop", "restart", "maintenance", "rate", "private", "group", "protocol", "protocolRestart", "connect"];
export declare const controlId: RegExp;
export interface ControlReceipt {
    id: string;
    actor: string;
    action: typeof controlActions[number];
    digest: string;
    at: number;
    owner: number;
    state: 'running' | 'confirmed' | 'failed' | 'unknown';
    steps: string[];
}
export interface MobileRegistry {
    controls?: ControlReceipt[];
    version: 1;
    maxDevices: number;
    devices: MobileDevice[];
    pairings: Pairing[];
    sessions: MobileSession[];
    audits: LoginAudit[];
    failures: Record<string, Failure>;
}
export declare function readMobileRegistry(): MobileRegistry;
export declare function updateMobileRegistry<T>(fn: (data: MobileRegistry) => T): T;
