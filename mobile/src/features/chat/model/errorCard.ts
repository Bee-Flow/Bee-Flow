/**
 * Which error card a failed turn gets, as the web's ChatErrorCard decides it:
 * an account problem keeps the server's sentence under its own heading, a turn
 * that stopped after some of its actions ran says how far it got and offers no
 * retry (that would carry the actions out twice), and anything else is a
 * service fault told in the member's words, the technical text behind Details.
 * Pinned by errorCard.lockstep.test.ts.
 */

import { errorKindOf } from './errorKind';
import type { ToolActivity } from './types';

export type ErrorCardKind = 'service' | 'account' | 'afterActions';

/** Which card an error text gets. `afterActions` wins: the turn did part of its work. */
export function errorCardKind(text: string, completedTools: number): ErrorCardKind {
    if (completedTools > 0) return 'afterActions';
    return errorKindOf(text).limit ? 'account' : 'service';
}

/** The tool calls that finished before the turn failed. */
export function completedToolCount(tools: readonly ToolActivity[] | undefined): number {
    return (tools ?? []).filter((tool) => tool.status === 'done' && !tool.failed).length;
}
