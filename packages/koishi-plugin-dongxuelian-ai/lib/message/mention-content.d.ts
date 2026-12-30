export type MentionSegment = {
    type: 'text';
    data: {
        text: string;
    };
} | {
    type: 'at';
    data: {
        qq: string;
        name?: string;
    };
} | {
    type: 'image';
    data: {
        file: string;
    };
} | {
    type: 'face';
    data: {
        id: string;
    };
};
export interface MentionContent {
    sentAt?: number;
    nickname?: string;
    segments: MentionSegment[];
}
export declare function captureMentionContent(event: {
    message?: unknown;
    time?: unknown;
}, content?: string, nickname?: string): MentionContent | undefined;
export declare function mentionPlainText(segments: MentionSegment[]): string;
