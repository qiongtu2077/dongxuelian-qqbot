interface LoggerLike {
    info(message: string): void;
    warn(message: string): void;
}
interface AutoRouteContext {
    logger(name: string): LoggerLike;
    [key: string]: unknown;
}
interface AutoRouteSession {
    userId?: string;
    selfId?: string;
    content?: string;
    author?: {
        id?: string;
    };
    event?: {
        user?: {
            id?: string;
        };
        message?: unknown[] | {
            elements?: unknown[];
            content?: unknown[];
        };
    };
    bot?: {
        selfId?: string;
    };
}
interface HandleAgentAutoRouteInput {
    ctx: AutoRouteContext;
    liveSession: AutoRouteSession;
    channelKey: string;
    currentUserId: string;
    userName: string;
    userText: string;
    forwardSummaryText?: string;
    recentUserMessages?: string[];
    searchContext?: ReturnType<typeof import('./search-context').buildPrivateSearchContext>;
    configureAgentQueue: (queue: Record<string, unknown>) => void;
}
interface HandleAgentAutoRouteResult {
    handled: boolean;
    reply?: string;
}
declare function handleAgentAutoRoute({ ctx, liveSession, channelKey, currentUserId, userName, userText, forwardSummaryText, recentUserMessages, searchContext, configureAgentQueue, }: HandleAgentAutoRouteInput): Promise<HandleAgentAutoRouteResult>;
declare const _default: {
    handleAgentAutoRoute: typeof handleAgentAutoRoute;
};
export = _default;
