import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderBuilderRuns } from '@/test/builderRunsHarness';
import { runDefinition } from '@/test/builderRunsFixtures';

/**
 * RM-9 on the client: ▶ Execute after a dry run has no replay data for an
 * earlier step that sends or writes, and the server refuses to run it for real
 * without a yes (409 side_effects_need_confirm). The confirm names those steps
 * as the canvas labels them; yes runs the step again with confirmSideEffects.
 */

const NEEDS = {
    kind: 'needs_confirm' as const, planToken: 'plan-A', simulated: ['hook'],
    steps: [{ stepId: 's1', type: 'action', tool: 'gmail_send', label: 'old label', effect: 'send' }],
    missingUpstream: ['s1'],
};

describe('useBuilderRuns — ▶ Execute that would run earlier steps for real', () => {
    it('asks, naming the steps, and runs again with confirmSideEffects on a yes', async () => {
        const h = renderBuilderRuns(runDefinition({ naam: 'Saved' }));
        h.deps.executeStep.mockResolvedValueOnce(NEEDS);
        await act(async () => { await h.result.current.handleExecuteStep('s2'); });

        expect(h.deps.confirm).toHaveBeenCalledTimes(1);
        const asked = h.deps.confirm.mock.calls[0][0] as { title: string; description: string; destructive?: boolean };
        expect(asked.description).toContain('Mail the customer');
        expect(asked.description).toContain('Simulated steps include Order hook.');
        expect(asked.destructive).toBe(true);
        expect(h.deps.executeStep).toHaveBeenCalledTimes(2);
        expect(h.deps.executeStep).toHaveBeenLastCalledWith('s2', { triggerPayload: { naam: 'Saved' }, confirmSideEffects: true, planToken: 'plan-A' });
    });

    it('does not confirm a missing plan and does not approve a different plan automatically', async () => {
        const h = renderBuilderRuns(runDefinition({}));
        h.deps.executeStep.mockResolvedValueOnce({ ...NEEDS, planToken: null });
        await act(async () => { await h.result.current.handleExecuteStep('s1'); });
        expect(h.deps.confirm).not.toHaveBeenCalled();
        expect(h.deps.setError).toHaveBeenLastCalledWith(expect.stringContaining('Nothing was started'));

        h.deps.executeStep.mockResolvedValueOnce(NEEDS).mockResolvedValueOnce({ ...NEEDS, planToken: 'plan-B' });
        await act(async () => { await h.result.current.handleExecuteStep('s1', { mode: 'upTo' }); });
        expect(h.deps.confirm).toHaveBeenCalledTimes(1);
        expect(h.deps.executeStep).toHaveBeenCalledTimes(3);
        expect(h.deps.executeStep).toHaveBeenLastCalledWith('s1', expect.objectContaining({ mode: 'upTo', planToken: 'plan-A' }));
        expect(h.deps.setError).toHaveBeenLastCalledWith(expect.stringContaining('plan changed'));
    });

    it('a no runs nothing more', async () => {
        const h = renderBuilderRuns(runDefinition());
        h.deps.executeStep.mockResolvedValueOnce(NEEDS);
        h.deps.confirm.mockResolvedValue(false);
        let out: unknown;
        await act(async () => { out = await h.result.current.handleExecuteStep('s2'); });
        expect(out).toEqual(NEEDS);
        expect(h.deps.executeStep).toHaveBeenCalledTimes(1);
    });

    it('Retry from here asks the same way, in mode from', async () => {
        const h = renderBuilderRuns(runDefinition());
        h.deps.executeStep.mockResolvedValueOnce(NEEDS);
        await act(async () => { await h.result.current.handleRetryFromStep('s2'); });
        expect(h.deps.executeStep).toHaveBeenLastCalledWith('s2', { mode: 'from', confirmSideEffects: true, planToken: 'plan-A' });
    });
});

describe('only run the working copy that the editor reviewed', () => {
    const flushDraft = async () => ({ draftRevision: 'reviewed' });

    it('binds dry and real actions to the last saved revision', async () => {
        const h = renderBuilderRuns(runDefinition(), { flushDraft });
        h.deps.api.dryRun.mockResolvedValue({ runId: 'dry' });
        h.deps.api.run.mockResolvedValue({ runId: 'live' });
        h.deps.api.formTest.mockResolvedValue({ runId: 'form' });
        await act(async () => { await h.result.current.onDryRun('hook'); });
        expect(h.deps.api.dryRun).toHaveBeenCalledWith('a1', expect.objectContaining({ expectedRevision: 'reviewed' }));
        await act(async () => { await h.result.current.onRunLive('hook'); });
        expect(h.deps.api.run).toHaveBeenCalledWith('a1', expect.objectContaining({ test: true, expectedRevision: 'reviewed' }));
        await act(async () => { await h.result.current.onFormTestRun({ name: 'A' }, { mode: 'dry' }); });
        expect(h.deps.api.formTest).toHaveBeenCalledWith('a1', expect.objectContaining({ expectedRevision: 'reviewed' }));
    });

    it('ignores a second step click and keeps the same revision through confirmation', async () => {
        const h = renderBuilderRuns(runDefinition(), { flushDraft });
        h.deps.executeStep.mockResolvedValueOnce(NEEDS);
        await act(async () => { await Promise.all([h.result.current.handleExecuteStep('s2'), h.result.current.handleExecuteStep('s2')]); });
        expect(h.deps.executeStep).toHaveBeenCalledTimes(2);
        expect(h.deps.executeStep).toHaveBeenNthCalledWith(1, 's2', { expectedRevision: 'reviewed' });
        expect(h.deps.executeStep).toHaveBeenNthCalledWith(2, 's2', { expectedRevision: 'reviewed', confirmSideEffects: true, planToken: 'plan-A' });
    });

    it('uses the automation ID returned by the first save, even before React re-renders', async () => {
        const h = renderBuilderRuns(runDefinition({}), { flushDraft: async () => ({ id: 'new-id', draftRevision: 'first' }) });
        await act(async () => { await h.result.current.handleExecuteStep('s1'); });
        expect(h.deps.executeStep).toHaveBeenCalledExactlyOnceWith('s1', expect.objectContaining({ automationId: 'new-id', expectedRevision: 'first' }));
    });

    it('reports the conflict to the recovery bar without rerunning the step', async () => {
        const h = renderBuilderRuns(runDefinition(), { flushDraft });
        const error = { code: 'automation_changed' };
        h.deps.executeStep.mockResolvedValueOnce({ kind: 'changed', error });
        await act(async () => { await h.result.current.handleExecuteStep('s2'); });
        expect(h.deps.noteManagedRefusal).toHaveBeenCalledWith(error);
        expect(h.deps.executeStep).toHaveBeenCalledTimes(1);
    });
});
