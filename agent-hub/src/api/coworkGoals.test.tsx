// The goal of a cowork (./coworkGoals.ts): every change of it is a line in the trail (server usecases/coworkAudit.mts),
// so a trail that is open reads again after the change.
import { act, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { useCoworkGoal } from './coworkGoals';
import { useCoworkTrail } from './coworkTrail';

afterEach(() => { vi.unstubAllGlobals(); });

const GOAL = { sentence: 'Answer every mail within a day', targetPercent: 90, check: null, approved: null, upToDate: false, count: null, results: [], trend: null };

describe('useCoworkGoal', () => {
    it.each([
        ['save', (goal: ReturnType<typeof useCoworkGoal>) => goal.save.mutateAsync({ sentence: GOAL.sentence, targetPercent: 90 })],
        ['approve', (goal: ReturnType<typeof useCoworkGoal>) => goal.approve.mutateAsync('fp1')],
        ['remove', (goal: ReturnType<typeof useCoworkGoal>) => goal.remove.mutateAsync()],
    ])('reads the open trail again after a %s', async (_name, change) => {
        const calls = stubRecordingFetch(({ url }) => (url.endsWith('/audit') ? jsonResponse({ entries: [] }) : jsonResponse({ goal: GOAL })));
        const audits = () => calls.filter((c) => c.method === 'GET' && c.url.endsWith('/c1/audit')).length;
        const { result } = renderHookWithClient(() => ({ goal: useCoworkGoal('c1'), trail: useCoworkTrail('c1', true) }));
        await waitFor(() => expect(result.current.trail.isSuccess).toBe(true));
        expect(audits()).toBe(1);
        await act(async () => { await change(result.current.goal); });
        await waitFor(() => expect(audits()).toBe(2));
    });
});
