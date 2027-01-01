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
/** 只采信存活进程的新鲜心跳，登录昵称仅供已配对的原生设备读取。 */
declare function connectionEvidence(now: number, qq?: string, req?: IncomingMessage): {
    masked: string;
    adapter: string;
    account: string;
    uptimeMs: null;
} | {
    nickname?: string | undefined;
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
