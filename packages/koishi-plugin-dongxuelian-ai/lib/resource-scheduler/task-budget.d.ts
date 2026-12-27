interface TaskBudgetInput {
    taskId?: string;
    kind?: string;
    source?: string;
    channelKey?: string;
    userId?: string;
    exclusive?: boolean;
    priority?: number;
    minMemMb?: number;
    degradable?: boolean;
    deferable?: boolean;
    fallbacks?: string[];
    queueTimeoutMs?: number;
    runTimeoutMs?: number;
}
type TaskBudget = Required<TaskBudgetInput>;
declare function normalizeTaskBudget(input: TaskBudgetInput): TaskBudget;
declare const _default: {
    DEFAULT_BUDGETS: Record<string, Partial<Required<TaskBudgetInput>>>;
    normalizeTaskBudget: typeof normalizeTaskBudget;
};
export = _default;
