type ResourceTask = import('./task-types').ResourceTask;
type ResourceTaskNotify = import('./task-types').ResourceTaskNotify;
type DailyReportDeliveryProgress = import('./task-types').DailyReportDeliveryProgress;
type ResourceTaskStatus = import('./task-types').ResourceTaskStatus;
type ResourceWorkerState = import('./task-types').ResourceWorkerState;
type ResourceTaskSummary = Pick<ResourceTask, 'id' | 'kind' | 'status' | 'priority' | 'createdAt' | 'updatedAt' | 'finishedAt'> & {
    hasError: boolean;
};
interface SubmitTaskInput {
    id?: string;
    kind: string;
    source?: string;
    channelKey?: string;
    userId?: string;
    priority?: number;
    expiresAt?: string;
    timeoutMs?: number;
    payload?: Record<string, unknown>;
    notify?: ResourceTaskNotify;
}
interface ListTasksOptions {
    statuses?: string[];
    limit?: number;
}
interface CountTasksOptions {
    statuses?: string[];
    limit?: number;
    kind?: string;
}
interface CountTasksByKindOptions {
    statuses?: string[];
    limit?: number;
    kind: string;
}
/**
 * 注册任务完成回调
 * @param fn 回调函数，接收 taskId 参数
 */
declare function registerTaskCompletedCallback(fn: (taskId: string) => void): void;
/**
 * 取消注册任务完成回调
 * @param fn 回调函数
 */
declare function unregisterTaskCompletedCallback(fn: (taskId: string) => void): void;
declare function ensureTaskDirs(): void;
declare function writeWorkerEvent(event: string, data?: Record<string, unknown>): void;
declare function createTaskId(kind: string, channelKey?: string): string;
declare function submitResourceTask(input: SubmitTaskInput): ResourceTask;
declare function parseResourceTask(value: unknown): ResourceTask | null;
declare function listResourceTasks(options?: ListTasksOptions): ResourceTask[];
declare function listActiveDailyReportTasks(): ResourceTask[];
declare function listTerminalTasksForNotification(matcher: (task: ResourceTask) => boolean, limit: number): ResourceTask[];
declare function countResourceTasks(options?: CountTasksOptions): number;
declare function countResourceTasksByKind(options: CountTasksByKindOptions, matcher?: (task: ResourceTask) => boolean): number;
declare function findResourceTaskByKindAndChannel(kind: string, channelKey: string, statuses?: string[]): ResourceTask | null;
declare function getTaskQueueSummary(statuses?: readonly ResourceTaskStatus[]): Record<string, number>;
declare function claimNextTask(kind: string | string[], workerName: string): ResourceTask | null;
declare function claimTaskById(taskId: string, workerName: string, kind?: string): ResourceTask | null;
declare function getResourceTaskByIdForKind(taskId: string, kind: string, statuses?: ResourceTaskStatus[]): ResourceTask | null;
declare function getResourceTaskById(taskId: string): ResourceTask | null;
declare function listResourceTasksForDiagnostics(): Promise<readonly ResourceTaskSummary[]>;
declare function readResourceTasksForDiagnosticDetail(id: string): ResourceTask[];
declare function markTaskRunning(task: ResourceTask, workerName: string, step?: string): ResourceTask;
declare function failIsolatedClaimingTask(task: ResourceTask, error: unknown, result?: Record<string, unknown>): ResourceTask;
declare function updateTaskStep(taskId: string, kind: string, step: string): ResourceTask | null;
declare function writeTaskResult(taskId: string, result: Record<string, unknown>): string;
declare function readDailyReportAnalysis(taskId: string): Record<string, unknown>;
declare function completeTask(task: ResourceTask, result?: Record<string, unknown>): ResourceTask;
declare function failTask(task: ResourceTask, error: unknown, result?: Record<string, unknown>): ResourceTask;
declare function deferTask(task: ResourceTask, reason?: string): ResourceTask;
declare function requeueTask(task: ResourceTask, reason?: string): ResourceTask;
declare function updateTaskNotifyStatus(task: ResourceTask, status: string, error?: string): ResourceTask;
declare function updateDailyReportDeliveryProgress(task: ResourceTask, progress: DailyReportDeliveryProgress): ResourceTask;
declare function cancelTaskWithResult(taskId: string, actor?: string, reason?: string): {
    ok: true;
} | {
    ok: false;
    code: string;
    message: string;
};
declare function cancelTask(taskId: string, actor?: string, reason?: string): boolean;
declare function cancelResourceTasksByKind(kind: string, statuses?: string[], actor?: string, reason?: string): ResourceTask[];
declare function discardConflictingPendingTasks(kind: string, actor: string): ResourceTask[];
declare function writeWorkerHeartbeat(workerName: string, state?: Partial<ResourceWorkerState>): ResourceWorkerState;
declare function listWorkerStates(): ResourceWorkerState[];
interface DiscardInterruptedResourceTaskStateResult {
    cancelled: number;
    workerStateFilesRemoved: number;
    supervisorStateFilesRemoved: number;
}
declare function discardInterruptedResourceTaskState(reason?: string): DiscardInterruptedResourceTaskStateResult;
declare function removeTaskFile(status: string, kind: string, taskId: string): boolean;
interface CleanupFinishedTasksOptions {
    retentionDays?: number;
    now?: number;
    maxScan?: number;
}
interface CleanupFinishedTasksResult {
    removed: number;
    resultsRemoved: number;
    orphanResultsRemoved: number;
    scanned: number;
}
declare function cleanupFinishedTasks(options?: CleanupFinishedTasksOptions): CleanupFinishedTasksResult;
declare const _default: {
    ensureTaskDirs: typeof ensureTaskDirs;
    writeWorkerEvent: typeof writeWorkerEvent;
    createTaskId: typeof createTaskId;
    submitResourceTask: typeof submitResourceTask;
    discardConflictingPendingTasks: typeof discardConflictingPendingTasks;
    getResourceTaskById: typeof getResourceTaskById;
    getResourceTaskByIdForKind: typeof getResourceTaskByIdForKind;
    findResourceTaskByKindAndChannel: typeof findResourceTaskByKindAndChannel;
    listResourceTasks: typeof listResourceTasks;
    listResourceTasksForDiagnostics: typeof listResourceTasksForDiagnostics;
    readResourceTasksForDiagnosticDetail: typeof readResourceTasksForDiagnosticDetail;
    listActiveDailyReportTasks: typeof listActiveDailyReportTasks;
    listTerminalTasksForNotification: typeof listTerminalTasksForNotification;
    countResourceTasks: typeof countResourceTasks;
    countResourceTasksByKind: typeof countResourceTasksByKind;
    getTaskQueueSummary: typeof getTaskQueueSummary;
    claimNextTask: typeof claimNextTask;
    claimTaskById: typeof claimTaskById;
    markTaskRunning: typeof markTaskRunning;
    failIsolatedClaimingTask: typeof failIsolatedClaimingTask;
    updateTaskStep: typeof updateTaskStep;
    writeTaskResult: typeof writeTaskResult;
    readDailyReportAnalysis: typeof readDailyReportAnalysis;
    completeTask: typeof completeTask;
    failTask: typeof failTask;
    deferTask: typeof deferTask;
    requeueTask: typeof requeueTask;
    updateTaskNotifyStatus: typeof updateTaskNotifyStatus;
    updateDailyReportDeliveryProgress: typeof updateDailyReportDeliveryProgress;
    cancelTask: typeof cancelTask;
    cancelTaskWithResult: typeof cancelTaskWithResult;
    cancelResourceTasksByKind: typeof cancelResourceTasksByKind;
    writeWorkerHeartbeat: typeof writeWorkerHeartbeat;
    listWorkerStates: typeof listWorkerStates;
    discardInterruptedResourceTaskState: typeof discardInterruptedResourceTaskState;
    removeTaskFile: typeof removeTaskFile;
    cleanupFinishedTasks: typeof cleanupFinishedTasks;
    registerTaskCompletedCallback: typeof registerTaskCompletedCallback;
    unregisterTaskCompletedCallback: typeof unregisterTaskCompletedCallback;
    _test: {
        parseResourceTask: typeof parseResourceTask;
    };
};
export = _default;
