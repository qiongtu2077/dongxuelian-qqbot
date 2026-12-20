export interface MessageTraceConfig {
    enabled: boolean;
    preview: boolean;
}
export declare const TRACE_CONFIG_FILE = "message-trace-config.json";
export declare function isMessageTraceConfig(value: unknown): value is MessageTraceConfig;
export declare function readMessageTraceConfig(dataDir?: string): MessageTraceConfig;
