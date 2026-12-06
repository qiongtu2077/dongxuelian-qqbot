export declare const JM_ALLOWLIST_FILE_NAME = "jm-private-allowlist.json";
export declare const JM_ACCOUNT_PATTERN: RegExp;
export declare const JM_MAX_ACCOUNTS = 200;
export declare function resolveJmDataDir(): string;
export declare function getJmAllowlistFile(): string;
export declare function validateJmAccounts(value: unknown): string[];
export declare function readJmExtraAccounts(): string[];
export declare function isJmExtractionAllowed(userId: unknown): boolean;
