import type { Incident } from './trace-incidents';
export interface DeviceIdentity {
    instanceId: string;
    deviceId: string;
}
export declare function knownIncidents(incidents: Incident[]): Set<string>;
export declare function markKnown(item: Incident): void;
export declare function pendingReminders(device: DeviceIdentity, incidents: Incident[]): {
    cursor: string | null;
    items: {
        id: string;
        category: "protocol" | "message" | "config" | "model" | "media" | "resource" | "service";
        count: number;
    }[];
};
export declare function confirmReminders(device: DeviceIdentity, incidents: Incident[], ids: string[]): {
    cursor: string | null;
};
export declare function forgetReminders(device: DeviceIdentity): void;
