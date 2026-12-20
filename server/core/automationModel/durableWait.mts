import { z } from 'zod';

export type WaitStatus = 'awaiting_time' | 'awaiting_callback';
export type WaitHandoff = { kind: 'time'; id: string; stepId: string }
    | { kind: 'callback'; id: string; stepId: string; tokenHash: string };

export const isDurableWait = (status: unknown): status is WaitStatus =>
    status === 'awaiting_time' || status === 'awaiting_callback';

const deadline = z.iso.datetime({ offset: true });
const timeout = z.number().int().min(60).max(30 * 86400);

export type WaitConfig = { waitMode?: unknown; until?: unknown; callbackTimeoutSeconds?: unknown };

export function waitIssue(step: WaitConfig): string | null {
    if (step.waitMode === 'until') {
        return deadline.safeParse(step.until).success ? null : 'Choose a date and time with a time zone.';
    }
    if (step.waitMode === 'callback') {
        return timeout.safeParse(step.callbackTimeoutSeconds).success ? null : 'Set the callback timeout to 60–2592000 seconds.';
    }
    return 'Choose a duration, date and time, or external callback.';
}

type FlowStep = { id?: string; type?: string; waitMode?: unknown; disabled?: boolean };
type Graph = { steps?: FlowStep[]; edges?: { from?: string; to?: string; label?: string }[] };

// Bind a credential to one explicit destination in the current leg. A second
// pause would have a different run id and must never reuse that credential.
export function callbackTarget(graph: Graph, stepId: string): string | null {
    const next = graph.edges?.filter(edge => edge.from === stepId && edge.label !== 'on_error') ?? [];
    const step = next.length === 1 && graph.steps?.find(s => s.id === next[0].to);
    return step && step.type === 'wait' && step.waitMode === 'callback' && !step.disabled ? step.id || null : null;
}
