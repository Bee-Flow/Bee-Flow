import { act, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { startProblem } from './useStartGuard';
import { useScheduleInput } from './CoworkScheduleQuestion';
import LiveAssignment from './assignments/LiveAssignment';
import AssignmentTestStep from './assignments/AssignmentTestStep';

const first = '2027-03-08T08:30:00Z';
const payload = { nextRunAt: first, timeOfDay: '09:30', timezone: 'Europe/Amsterdam', repeatInterval: 'biweekly',
    title: 'Plan my week', prompt: 'Prepare notes', modelTier: 'auto', daysOfWeek: ['mon', 'thu'] };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('reviewing the first run', () => {
    it('rechecks the date before creating held steps, even if a tab delayed its timer', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const user = userEvent.setup();
        vi.setSystemTime(new Date(Date.parse(first) - 5_000));
        const start = vi.fn();
        const noop = vi.fn();
        renderWithClient(<AssignmentTestStep payload={payload} state={{ phase: 'idle' }} onStart={start} onAgain={null}
            onStop={noop} onTurnOn={noop} turningOn={false} turnOnError={null} onBack={noop} onReword={noop} onOpen={noop} />);
        expect(screen.getByTestId('cowork-first-run')).toHaveTextContent('09:30');
        const test = screen.getByTestId('assignment-test-start');
        expect(test).toBeEnabled();
        vi.setSystemTime(new Date(Date.parse(first) + 1_000));
        await user.click(test);
        expect(start).not.toHaveBeenCalled();
        expect(test).toBeDisabled();
        expect(screen.getByText(/That moment has passed/)).toBeVisible();
    });

    it('keeps the confirmation key on a lost response and never reports an unconfirmed start', async () => {
        const user = userEvent.setup();
        const calls = stubRecordingFetch(() => {
            if (calls.length === 1) return jsonResponse({}, 502);
            return jsonResponse({ code: 'cowork_already_created' }, 409);
        });
        const onCreated = vi.fn();
        renderWithClient(<LiveAssignment payload={{ ...payload, nextRunAt: '2099-01-23T08:30:00Z' }} onBack={vi.fn()} onCreated={onCreated} />);
        const start = screen.getByRole('button', { name: 'Turn on' });
        await user.click(start);
        expect(await screen.findByText(/could not confirm the start/)).toBeVisible();
        expect(calls).toHaveLength(1);
        await user.click(start);
        expect(await screen.findByText(/already saved this request/)).toBeVisible();
        expect(calls).toHaveLength(2);
        const keys = vi.mocked(fetch).mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'));
        expect(keys[0]).toBeTruthy();
        expect(keys[1]).toBe(keys[0]);
        expect(onCreated).not.toHaveBeenCalled();
    });

    it('opens the original assignment when the server identifies the prior confirmation', async () => {
        const user = userEvent.setup();
        const calls = stubRecordingFetch(() => jsonResponse({ code: 'cowork_already_created', details: { id: 'existing' } }, 409));
        const open = vi.fn();
        renderWithClient(<LiveAssignment payload={{ ...payload, nextRunAt: '2099-01-23T08:30:00Z' }} onBack={vi.fn()} onCreated={open} />);
        await user.click(screen.getByRole('button', { name: 'Turn on' }));
        await waitFor(() => expect(open).toHaveBeenCalledWith('existing'));
        expect(calls).toHaveLength(1);
    });

    it('keeps the original source and explains a disconnected mailbox at the final confirmation', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ code: 'mail_not_connected', error: 'mail_not_connected' }, 409));
        const onCreated = vi.fn();
        const user = userEvent.setup();
        renderWithClient(<LiveAssignment payload={{
            title: 'Summarise incoming mail', prompt: 'Summarise each new mail', triggerKind: 'app_event', agentId: 'a1',
            trigger: { provider: 'msgraph', event: 'mail.new' }, repeatInterval: null, modelTier: 'auto', timezone: 'Europe/Amsterdam',
        }} onBack={vi.fn()} onCreated={onCreated} />);
        await user.click(screen.getByRole('button', { name: 'Turn on' }));
        expect(await screen.findByText(/That mail account is not connected/)).toBeVisible();
        expect(screen.getByText(/Outlook/)).toBeVisible();
        expect(onCreated).not.toHaveBeenCalled();
        expect(calls).toHaveLength(1);
        expect(calls[0]?.body).toMatchObject({ trigger: { provider: 'msgraph' } });
    });

    it('never starts an expired schedule from an open live confirmation', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(Date.parse(first) - 5_000));
        const calls = stubRecordingFetch(() => jsonResponse({ id: 'a1' }));
        const back = vi.fn();
        renderWithClient(<LiveAssignment payload={payload} onBack={back} onCreated={vi.fn()} />);
        const enable = screen.getByRole('button', { name: 'Turn on' });
        expect(enable).toBeEnabled();
        expect(screen.getByTestId('cowork-first-run')).toHaveTextContent('09:30');
        act(() => vi.advanceTimersByTime(5_001));
        expect(enable).toBeDisabled();
        expect(screen.getByText(/That moment has passed/)).toBeVisible();
        // Keep the expired date while userEvent dispatches pointer and focus events on real timers.
        const now = Date.now();
        vi.useRealTimers();
        vi.useFakeTimers({ toFake: ['Date'], now });
        const user = userEvent.setup();
        await user.click(enable);
        expect(calls).toHaveLength(0);
        await user.click(screen.getByRole('button', { name: 'Back' }));
        expect(back).toHaveBeenCalledOnce();
    });

    it('does not silently normalize a DST gap or let a stale clock block an explicit Run now', () => {
        const now = Date.parse('2027-03-01T00:00:00Z');
        expect(startProblem({ ...payload, nextRunAt: '2027-03-28T01:30:00Z', timeOfDay: '02:30' }, now)).toBe('invalid');
        expect(startProblem({ ...payload, nextRunAt: 'not-a-date' }, now)).toBe('invalid');
        expect(startProblem({ ...payload, startNow: true }, Date.parse(first) + 60_000)).toBeNull();
    });

    it.each([
        ['daily', 7], ['weekdays', 8], ['weekly', 8],
    ] as const)('allows a later first %s run and keeps it when revisiting the schedule', (repeatInterval, day) => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2027, 1, 21, 12));
        const draft = { ...payload, repeatInterval, daysOfWeek: repeatInterval === 'weekly' ? ['mon'] : [],
            nextRunAt: new Date(2027, 1, 22, 9, 30).toISOString() };
        const { result } = renderHook(() => useScheduleInput({ payload: draft, once: false, change: true }));
        expect(result.current.showFrom).toBe(true);
        expect(result.current.date).toBe('');
        act(() => result.current.setDate('2027-03-07'));
        const answer = result.current.answer();
        expect(answer?.nextRunAt).toBe(new Date(2027, 2, day, 9, 30).toISOString());
        const edit = renderHook(() => useScheduleInput({ payload: { ...draft, ...answer }, once: false, change: true }));
        act(() => edit.result.current.setTime('08:15'));
        expect(edit.result.current.answer()?.nextRunAt).toBe(new Date(2027, 2, day, 8, 15).toISOString());
        act(() => edit.result.current.setDate('2027-02-20'));
        expect(edit.result.current.gap).toBe('past');
        act(() => edit.result.current.setDate(''));
        expect(edit.result.current.answer()?.nextRunAt).toBe(new Date(2027, 1, 22, 8, 15).toISOString());
    });

    it('keeps multiple days and the anchor week, and clears both when changing to daily', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2027, 1, 21, 12));
        const { result } = renderHook(() => useScheduleInput({ payload, once: false, change: true }));
        act(() => result.current.setTime('13:00'));
        expect(result.current.answer()).toMatchObject({ timeOfDay: '13:00', daysOfWeek: ['mon', 'thu'], nextRunAt: new Date(2027, 2, 8, 13).toISOString() });
        act(() => result.current.setDays(['thu']));
        expect(result.current.answer()?.nextRunAt).toBe(new Date(2027, 2, 11, 13).toISOString());
        act(() => result.current.setDays([]));
        expect(result.current.answer()).toBeNull();
        act(() => result.current.setRepeat('daily'));
        expect(result.current.answer()).toEqual({ repeatInterval: 'daily', timeOfDay: '13:00', nextRunAt: new Date(2027, 1, 21, 13).toISOString() });
    });
});
