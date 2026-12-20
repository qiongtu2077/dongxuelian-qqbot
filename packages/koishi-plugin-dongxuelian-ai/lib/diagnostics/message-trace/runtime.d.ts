export declare const RUNTIME_CODES: Readonly<{
    readonly 'service.ready': "service";
    readonly 'service.disposed': "service";
    readonly 'service.start_failed': "service";
    readonly 'service.stop_failed': "service";
    readonly 'service.interrupted': "service";
    readonly 'protocol.online': "protocol";
    readonly 'protocol.offline': "protocol";
    readonly 'protocol.connecting': "protocol";
    readonly 'protocol.stopped': "protocol";
    readonly 'protocol.switched': "protocol";
    readonly 'protocol.switch_failed': "protocol";
    readonly 'resource.critical': "resource";
    readonly 'resource.available': "resource";
    readonly 'media.failed': "media";
    readonly 'media.available': "media";
    readonly 'config.saved': "config";
    readonly 'config.failed': "config";
    readonly 'config.invalid': "config";
    readonly 'config.valid': "config";
    readonly 'maintenance.enabled': "config";
    readonly 'maintenance.disabled': "config";
    readonly 'push.report': "message";
    readonly 'push.report_notice': "message";
    readonly 'push.report_unknown': "message";
    readonly 'push.reminder': "message";
    readonly 'push.reminder_failed': "message";
}>;
type RuntimeCode = keyof typeof RUNTIME_CODES;
declare const subjects: readonly ["bot", "onebot", "napcat", "sl", "settings", "trace", "participation", "memory", "image", "voice", "file", "report", "reminder", "throttle", "maintenance"];
type Subject = typeof subjects[number];
export interface RuntimeEvent {
    id: string;
    code: RuntimeCode;
    at: number;
    subject: Subject;
    account?: string;
    taskKey?: string;
}
export declare function eventKey(value: string): string;
export declare function recordRuntime(code: RuntimeCode, subject: Subject, account?: string, taskId?: string): void;
export declare function observeMedia(event: string, kind: unknown, taskId: unknown): void;
export declare function readRuntimeEvents(now?: number): Promise<{
    rows: RuntimeEvent[];
    incomplete: boolean;
}>;
export {};
