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
export interface MobileRegistry {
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
