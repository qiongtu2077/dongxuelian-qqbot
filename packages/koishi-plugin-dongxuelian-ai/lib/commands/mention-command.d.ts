declare const handled: (response?: unknown) => {
    matched: true;
    response?: unknown;
};
type CachedMessage = NonNullable<ReturnType<typeof import('../conversation').loadTodayCacheFromDisk>>['messages'][number];
interface MentionInternal {
    getMsg?: (messageId: string | number) => unknown;
    sendGroupForwardMsg?: (groupId: string | number, messages: unknown) => unknown;
}
interface MentionSession {
    selfId?: string;
    bot?: {
        selfId?: string;
        internal?: MentionInternal;
    };
}
export declare function handleMentionCommand(session: MentionSession, groupId: string, userId: string, messages: CachedMessage[]): Promise<ReturnType<typeof handled>>;
export {};
