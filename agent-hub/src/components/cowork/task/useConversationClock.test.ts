// A new time Bee proposed in the conversation (./useConversationClock.ts): a yes saves it, also while a run is going
// on (the server keeps a time saved during a run, stores/coworkClock.mts), and the person is told what that means.
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CoworkItem } from '@/api/cowork.types';
import type { useCoworkItemActions } from '@/api/coworkTask';
import { interpolate, type TranslateFn } from '@/hooks/useTranslation';
import useConversationClock from './useConversationClock';

type Update = ReturnType<typeof useCoworkItemActions>['change'];

const ITEM = { id: 'c1', title: 'Weekly digest', prompt: 'Sum up the week.', isActive: true, runCount: 2, triggerKind: 'schedule', repeatInterval: 'daily', daysOfWeek: null, timeOfDay: '09:00', timezone: 'Europe/Amsterdam', nextRunAt: '2099-01-01T08:00:00.000Z' } as CoworkItem;
const PROPOSAL = { repeatInterval: 'daily' as const, daysOfWeek: null, timeOfDay: '07:30', timezone: 'Europe/Amsterdam', nextRunAt: '2099-01-02T06:30:00.000Z' };
const t = ((_key: string, en: string, params?: Record<string, unknown>) => interpolate(en, params as Record<string, string> | undefined)) as TranslateFn;

function clock(live: boolean) {
    const mutate = vi.fn((_change: unknown, options?: { onSuccess?: () => void }) => options?.onSuccess?.());
    const update = { isPending: false, mutate } as unknown as Update;
    const reply = vi.fn();
    const hook = renderHook(() => useConversationClock(ITEM, live, update, reply, t));
    act(() => hook.result.current.propose(PROPOSAL));
    return { hook, mutate, reply };
}

describe('useConversationClock', () => {
    it('a yes while a run is going on saves the new time at once, and says the run finishes first', () => {
        const { hook, mutate, reply } = clock(true);
        expect(hook.result.current.disabled).toBe(false);
        act(() => hook.result.current.confirm());
        expect(mutate).toHaveBeenCalledWith(PROPOSAL, expect.anything());
        expect(reply).toHaveBeenCalledWith(expect.stringContaining('The run that is going on now finishes first.'));
        expect(hook.result.current.schedule).toBeUndefined();
    });

    it('a yes with nothing running saves it without that note', () => {
        const { hook, mutate, reply } = clock(false);
        act(() => hook.result.current.confirm());
        expect(mutate).toHaveBeenCalledTimes(1);
        expect(reply).toHaveBeenCalledWith(expect.stringMatching(/^Saved\. From now on it runs /));
        expect(reply).not.toHaveBeenCalledWith(expect.stringContaining('finishes first'));
    });
});
