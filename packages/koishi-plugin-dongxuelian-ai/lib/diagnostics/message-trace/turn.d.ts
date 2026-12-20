/**
 * MODULE: 从现有预算事件读取真实队列、取消和截止时间。
 * 不自行设置超时或修改预算。所有异步事件均以原轮次携带的追踪身份为准。
 */
import type { ChatTurnBudget, TurnEvent } from '../../lifecycle/chat-turn-budget';
export declare function observeTurn(turn: ChatTurnBudget, name: string, detail: TurnEvent): void;
