import type { IncomingMessage } from 'node:http';
import type { MobileDevice } from './mobile-state';
export declare class MobileAuthError extends Error {
    readonly code: string;
    readonly status: number;
    constructor(code: string, message: string, status?: number);
}
export declare function mobileSource(req: IncomingMessage): string;
export declare function recordMobileLogin(event: string, source: string, ok: boolean, deviceId?: string): void;
export declare function mobileLoginLimited(source: string): boolean;
export declare function beginMobileMigration(input: Record<string, unknown>): {
    address: string;
    id: string;
    deviceId: string;
    nonce: string;
    expiresAt: number;
    purpose: string;
    protocol: number;
    minClientProtocol: number;
    instanceId: string;
    name: string;
    fingerprint: string;
    validTo: string;
};
export declare function authorizeMobileMigration(input: Record<string, unknown>): {
    address: string;
    pairingId: string;
    code: string;
    expiresAt: number;
    purpose: string;
    protocol: number;
    minClientProtocol: number;
    instanceId: string;
    name: string;
    fingerprint: string;
    validTo: string;
};
export declare function createPairing(address: unknown, name: unknown, source: string): {
    name: string;
    address: string;
    pairingId: string;
    code: string;
    expiresAt: number;
    protocol: number;
    minClientProtocol: number;
    instanceId: string;
    fingerprint: string;
    validTo: string;
};
export declare function cancelPairing(id: unknown, source: string): void;
export declare function manualPairingInfo(input: Record<string, unknown>): {
    protocol: number;
    instanceId: string;
    fingerprint: string;
    pairingId: string;
    expiresAt: number;
};
export declare function pairDevice(input: Record<string, unknown>, source: string, purpose?: 'pair' | 'migrate'): {
    tools: true;
    token: string;
    expiresAt: number;
    deviceId: string;
    instanceId: string;
    protocol: number;
} | {
    tools?: undefined;
    token: string;
    expiresAt: number;
    deviceId: string;
    instanceId: string;
    protocol: number;
} | {
    deviceId: string;
    instanceId: string;
    protocol: number;
    recover: true;
};
export declare function deviceChallenge(input: Record<string, unknown>): {
    protocol: number;
    purpose: string;
    id: string;
    nonce: string;
    deviceId: string;
    instanceId: string;
    fingerprint: string;
    expiresAt: number;
};
export declare function authenticateDevice(input: Record<string, unknown>, source: string): {
    tools: true;
    token: string;
    expiresAt: number;
    deviceId: string;
    instanceId: string;
    protocol: number;
} | {
    tools?: undefined;
    token: string;
    expiresAt: number;
    deviceId: string;
    instanceId: string;
    protocol: number;
};
export declare function mobileSession(req: IncomingMessage): {
    device: MobileDevice;
    session: import("./mobile-state").MobileSession;
    instanceId: string;
    viaBearer: boolean;
} | null;
export declare function elevateMobileSession(req: IncomingMessage, adminStamp: string): void;
export declare function closeMobileSession(req: IncomingMessage): void;
export declare function revokeMobileDevice(id: unknown, source: string, actorId?: string): void;
