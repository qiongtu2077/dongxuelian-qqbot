export interface MobileIdentity {
    instanceId: string;
    name: string;
    createdAt: number;
    version: 1;
}
export declare function getMobileIdentity(): {
    cert: string;
    key: string;
    fingerprint: string;
    validTo: string;
    instanceId: string;
    name: string;
    createdAt: number;
    version: 1;
};
export declare function ensureMobileIdentity(): {
    cert: string;
    key: string;
    fingerprint: string;
    validTo: string;
    instanceId: string;
    name: string;
    createdAt: number;
    version: 1;
};
export declare function normalizeServerAddress(input: unknown): string;
export declare function publicMobileIdentity(): {
    protocol: number;
    minClientProtocol: number;
    instanceId: string;
    name: string;
    fingerprint: string;
    validTo: string;
};
