import type { IncomingMessage, ServerResponse } from 'http';
interface LegacyNapcatStatus {
    running: boolean;
    login: 'online' | 'waiting-login' | 'offline';
    webui: boolean;
    onebot: boolean;
    webuiPort: number;
    onebotPort: number;
    qqExecutable: string;
    processes: string[];
}
type RouteHandler = (req: IncomingMessage, res: ServerResponse, pathname: string, url: URL) => unknown;
declare function stopKoishiProcesses(): void;
declare function getLegacyNapcatStatus(): LegacyNapcatStatus;
declare function readKoishiSelfId(): string;
/** 状态证据过期后不继续显示在线。机器人的当前进程必须仍存在。 */
declare function connectionEvidence(now: number, qq?: string): {
    masked: string;
    adapter: string;
    account: string;
    uptimeMs: null;
} | {
    masked: any;
    adapter: any;
    account: any;
    uptimeMs: number;
};
declare function resolveNapcatRestartQq(): string;
declare const _default: {
    routes: Record<string, RouteHandler>;
    resolveKoishiListenPort: () => number;
    stopKoishiProcesses: typeof stopKoishiProcesses;
    getLegacyNapcatStatus: typeof getLegacyNapcatStatus;
    readKoishiSelfId: typeof readKoishiSelfId;
    connectionEvidence: typeof connectionEvidence;
    resolveNapcatRestartQq: typeof resolveNapcatRestartQq;
};
export = _default;
