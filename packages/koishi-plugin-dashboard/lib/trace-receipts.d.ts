import type { Incident } from './trace-incidents';
export interface DeviceIdentity {
    instanceId: string;
    deviceId: string;
}
export declare function knownIncidents(incidents: Incident[]): Set<string>;
export declare function markKnown(item: Incident): void;
/** 同时返回本设备已签收且仍需处理的编号，供手机撤下已知悉或已恢复的通知。 */
export declare function pendingReminders(device: DeviceIdentity, incidents: Incident[]): {
    cursor: string | null;
    items: {
        id: string;
        category: "protocol" | "message" | "config" | "model" | "media" | "resource" | "service";
        count: number;
    }[];
    active: string[];
};
export declare function confirmReminders(device: DeviceIdentity, incidents: Incident[], ids: string[]): {
    cursor: string | null;
};
export declare function forgetReminders(device: DeviceIdentity): void;
