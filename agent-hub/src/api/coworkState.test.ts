import { describe, expect, it } from 'vitest';
import { canApprove, endedByOwner, isPlanBusy, isRunning, needsItsSteps, refusalCode } from './coworkState';
import { CoworkRequestError } from './coworkApi';
import { RefusedError } from './mutate';
import type { PlanState } from './coworkPlan.types';

const plan = (over: Partial<PlanState> = {}): PlanState => ({
    automationId: 'a', approved: null, widens: [], upToDate: false,
    draft: { view: { trigger: null, steps: [], makeUp: { fixed: 0, ai: 0, ask: 0, deliver: 0 } }, permissions: { v: 1, grants: [], sends: 'none', ai: false, outsideText: false }, findings: [], fingerprint: 'f' },
    ...over,
});
const tried = (over: object = {}) => ({ status: 'passed' as const, current: true, required: true, blocksApproval: false, summary: null, problems: [], rounds: 1, ...over });
const job = (status: 'running' | 'done') => ({ id: 'j', kind: 'make' as const, status, phase: null, round: 0, steps: [], step: null, tryId: null, startedAt: '', finishedAt: null, errorCode: null, error: null, summary: null, stale: false });

describe('isRunning', () => {
    it('a run is on the go until neither the status nor an open run says so', () => {
        expect(isRunning({ lastStatus: 'running' })).toBe(true);
        expect(isRunning({ lastStatus: 'success', currentRunStartedAt: '2026-12-01T09:00:00Z' })).toBe(true);
        expect(isRunning({ lastStatus: 'pending', running: true })).toBe(true);
        expect(isRunning({ lastStatus: 'success', currentRunStartedAt: null })).toBe(false);
        expect(isRunning(null)).toBe(false);
    });
});

it('a run its owner stopped, or chose not to send, is no failure', () => {
    expect(endedByOwner('stopped')).toBe(true);
    expect(endedByOwner('error')).toBe(false);
});

describe('the steps', () => {
    it('are busy while they are made, and while a test of exactly them runs, whoever started it', () => {
        expect(isPlanBusy(plan({ job: job('running') }))).toBe(true);
        expect(isPlanBusy(plan({ tried: tried({ status: 'running' }) }))).toBe(true);
        expect(isPlanBusy(plan({ tried: tried({ status: 'running', current: false }) }))).toBe(false);
        expect(isPlanBusy(plan({ job: job('done'), tried: tried() }))).toBe(false);
    });

    it('may be approved when they are made from the saved instructions, nothing of them is on the go and no test is in the way', () => {
        expect(canApprove(plan({ tried: tried() }))).toBe(true);
        expect(canApprove(plan())).toBe(true);
        for (const over of [{ stale: true }, { upToDate: true }, { draft: null }, { job: job('running') }, { tried: tried({ status: 'running' }) }, { tried: tried({ status: 'failed', blocksApproval: true }) }]) {
            expect(canApprove(plan(over)), JSON.stringify(over)).toBe(false);
        }
        expect(canApprove(null)).toBe(false);
    });

    it('stay on an assignment that starts on an event and has no agent', () => {
        expect(needsItsSteps({ triggerKind: 'webhook' })).toBe(true);
        expect(needsItsSteps({ triggerKind: 'webhook', agentId: 'a1' })).toBe(false);
        expect(needsItsSteps({ triggerKind: 'schedule' })).toBe(false);
    });
});

it('a refusal has a code, wherever it came through', () => {
    expect(refusalCode(new CoworkRequestError('x', 'cowork_time_passed'))).toBe('cowork_time_passed');
    expect(refusalCode(new RefusedError('x', { status: 409, body: { code: 'cowork_plan_stale' } }))).toBe('cowork_plan_stale');
    expect(refusalCode(new Error('network'))).toBeNull();
});
