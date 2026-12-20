interface LoggerLike {
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
}
interface SafeSendContext {
    logger(name: string): LoggerLike;
    bots?: BotLike[];
    bot?: BotLike;
    setTimeout?: typeof setTimeout;
}
interface BotLike {
    selfId?: string;
    sendPrivateMessage?: (id: string, message: string) => Promise<unknown> | unknown;
    internal?: {
        sendPrivateMsg?: (id: string, message: unknown) => Promise<unknown> | unknown;
    };
}
interface SafeSendSessionLike {
    guildId?: string;
    channelId?: string;
    isDirect?: boolean;
    userId?: string;
    username?: string;
    messageId?: string;
    content?: string;
    selfId?: string;
    author?: {
        id?: string;
        nick?: string;
        name?: string;
    };
    event?: {
        user?: {
            id?: string;
        };
        selfId?: string;
    };
    bot?: BotLike;
    send(message: unknown): Promise<unknown> | unknown;
}
interface SendOptions {
    traceKind?: 'reply' | 'notice' | 'command';
    noQuote?: boolean;
    noReplyTo?: boolean;
    forceQuote?: boolean;
    quoteMessageId?: string | number;
    personaName?: string;
    allowRestrictedFallback?: boolean;
    randomFreshness?: {
        channelKey: string;
        triggerMessageVersion: number;
        explicitVersion: number;
        triggerAt: number;
    };
    now?: () => number;
    time?: {
        now?: () => number;
    };
    [key: string]: unknown;
}
interface SafeSendRareVoiceOptions {
    traceKind?: 'reply' | 'notice';
    allowRestrictedFallback?: boolean;
}
interface RepeatMfaceMessageSegment {
    type: 'mface';
    data: {
        emoji_id: string;
        emoji_package_id?: string;
        key?: string;
        summary?: string;
    };
}
interface RepeatPayload {
    type?: string;
    message?: readonly RepeatMfaceMessageSegment[];
}
interface RepeatCandidateLike {
    reply?: string;
    kind?: string;
    payload?: RepeatPayload;
}
type ResolveBot = (() => BotLike | null | undefined) | null;
type FreshnessChecker = ((isRandom: boolean, sendOptions: SendOptions) => boolean) | null;
declare function logStaleRandomSkip(ctx: SafeSendContext, stage: string, options?: SendOptions): void;
declare function resetSendFailState(): void;
/** 发送语音等非文本内容前复用同一套冻结保护。 */
declare function canSendDuringSafeSendWindow(ctx: SafeSendContext, session: SafeSendSessionLike, prefix: string): boolean;
declare function safeSendRepeat(ctx: SafeSendContext, session: SafeSendSessionLike, candidate: RepeatCandidateLike | string): Promise<boolean>;
declare function safeSendReply(ctx: SafeSendContext, session: SafeSendSessionLike, reply: string, isRandom?: boolean, resolveBot?: ResolveBot, sendOptions?: SendOptions, freshnessChecker?: FreshnessChecker): Promise<void>;
/** 尝试发送罕见固定语音；失败时返回 false 交给文字回复回退。 */
declare function safeSendRareVoice(ctx: SafeSendContext, session: SafeSendSessionLike, options?: SafeSendRareVoiceOptions): Promise<boolean>;
declare const _default: {
    logStaleRandomSkip: typeof logStaleRandomSkip;
    safeSendRepeat: typeof safeSendRepeat;
    safeSendReply: typeof safeSendReply;
    safeSendRareVoice: typeof safeSendRareVoice;
    canSendDuringSafeSendWindow: typeof canSendDuringSafeSendWindow;
    resetSendFailState: typeof resetSendFailState;
};
export = _default;
