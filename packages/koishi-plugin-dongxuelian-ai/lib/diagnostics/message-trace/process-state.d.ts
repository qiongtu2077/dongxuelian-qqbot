interface Exit {
    id: string;
    at: number;
}
export declare function readInterruptedProcesses(now: number): Exit[];
export declare function recordProcessOwner(id: string, at: number, disposed: boolean): void;
export {};
