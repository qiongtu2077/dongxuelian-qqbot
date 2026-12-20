import { type KeyObject } from 'node:crypto';
export declare function readLegacyBinding(key: KeyObject): {
    address: string;
    binding: string;
} | undefined;
