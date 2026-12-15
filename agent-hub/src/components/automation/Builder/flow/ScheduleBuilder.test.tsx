import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import ScheduleBuilder from './ScheduleBuilder';

/** The trigger editor's wiring: every edit goes into the draft and comes straight back as props. */
function Harness({ initial, onCron }: { initial: string; onCron: (cron: string) => void }) {
    const [value, setValue] = useState({ cron: initial, tz: 'Europe/Amsterdam' });
    return (
        <ScheduleBuilder
            cron={value.cron}
            tz={value.tz}
            onChange={(next) => { setValue(next); onCron(next.cron); }}
        />
    );
}

describe('ScheduleBuilder — the custom pattern field', () => {
    beforeEach(() => {
        // The next-runs preview is the server's; these tests are about the field.
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ valid: true, next: [] }), {
            status: 200, headers: { 'Content-Type': 'application/json' },
        })));
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    it('keeps the field while a pattern is typed that passes through a preset shape', async () => {
        const user = userEvent.setup();
        const onCron = vi.fn();
        render(<Harness initial="0 9 * * *" onCron={onCron} />, { wrapper: queryWrapper() });

        await user.selectOptions(screen.getByDisplayValue('Daily'), 'custom');
        const field = screen.getByPlaceholderText('0 9 * * 1');
        await user.clear(field);
        // `0 9 * * 1` is a weekly preset on the way to weekdays-only.
        await user.type(field, '0 9 * * 1-5');

        expect(screen.getByPlaceholderText('0 9 * * 1')).toHaveValue('0 9 * * 1-5');
        expect(onCron).toHaveBeenLastCalledWith('0 9 * * 1-5');
    });

    it('still follows a pattern that changes from outside', async () => {
        const { rerender } = render(<ScheduleBuilder cron="0 9 * * *" tz="Europe/Amsterdam" onChange={() => {}} />, { wrapper: queryWrapper() });
        expect(screen.getByDisplayValue('Daily')).toBeInTheDocument();
        rerender(<ScheduleBuilder cron="30 8 * * 1,3" tz="Europe/Amsterdam" onChange={() => {}} />);
        expect(await screen.findByDisplayValue('Weekly')).toBeInTheDocument();
    });

    it('does not edit a missing schedule when opened and makes the first choice explicit', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(<ScheduleBuilder cron="" onChange={onChange} />, { wrapper: queryWrapper() });
        const frequency = screen.getByRole('combobox', { name: 'How often' });
        expect(frequency).toHaveValue('');
        expect(onChange).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        await user.selectOptions(frequency, 'weekday');
        expect(onChange).toHaveBeenCalledExactlyOnceWith({ cron: '0 9 * * 1,2,3,4,5', tz: 'Europe/Amsterdam', skipHolidays: false });
    });

    it('uses the current time when switching to custom and keeps the only day until another is selected', async () => {
        const user = userEvent.setup();
        const onCron = vi.fn();
        render(<Harness initial="15 8 * * 4" onCron={onCron} />, { wrapper: queryWrapper() });
        const thu = screen.getByRole('button', { name: 'Thu', pressed: true });
        await user.click(thu);
        expect(onCron).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Wed' }));
        await user.click(thu);
        await user.selectOptions(screen.getByRole('combobox', { name: 'Hour' }), '0');
        await user.selectOptions(screen.getByRole('combobox', { name: 'How often' }), 'custom');
        expect(screen.getByRole('textbox', { name: 'Cron notation' })).toHaveValue('15 0 * * 3');
    });

    it('previews the same time zone and holiday calendar as the draft without rewriting a weekday range', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        const value = { cron: '0 9 * * 1-5', tz: 'UTC', skipHolidays: true };
        render(<ScheduleBuilder {...value} onChange={onChange} />, { wrapper: queryWrapper() });
        await waitFor(() => expect(fetch).toHaveBeenCalled());
        const request = vi.mocked(fetch).mock.calls[0][1];
        expect(JSON.parse(String(request?.body))).toEqual({ ...value, count: 3 });
        expect(screen.getByRole('switch')).toBeChecked();
        expect(onChange).not.toHaveBeenCalled();
        await user.selectOptions(screen.getByRole('combobox', { name: 'Time zone' }), 'Europe/London');
        expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...value, tz: 'Europe/London' });
    });

    it('cancels prior previews immediately, even during the pause before the next request', async () => {
        const request = vi.mocked(fetch);
        request.mockImplementationOnce(() => new Promise<Response>(() => {}));
        request.mockResolvedValueOnce(Response.json({ valid: true, next: ['2027-08-02T11:00:00Z'] }));
        const ui = (cron: string) => <ScheduleBuilder cron={cron} tz="UTC" onChange={vi.fn()} />;
        const { rerender } = render(ui('0 10 * * *'), { wrapper: queryWrapper() });
        await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
        const signal = request.mock.calls[0][1]?.signal;
        rerender(ui('0 11 * * *'));
        expect(signal?.aborted).toBe(true);
        expect(await screen.findByText(/Next runs: .*11:00/)).toBeInTheDocument();
        rerender(ui('0 12 * * *'));
        expect(screen.queryByText(/11:00/)).not.toBeInTheDocument();
        expect(screen.getByText('Computing…')).toBeInTheDocument();
    });

    it('separates a failed request from a valid schedule that skips all its dates', async () => {
        const user = userEvent.setup();
        const request = vi.mocked(fetch);
        request.mockResolvedValueOnce(Response.json({ error: 'Retry' }, { status: 503 }));
        request.mockResolvedValueOnce(Response.json({ valid: true, next: [], skipped: [{ date: '2026-12-25' }] }));
        render(<ScheduleBuilder cron="0 8 25 12 *" skipHolidays onChange={vi.fn()} />, { wrapper: queryWrapper() });
        expect(await screen.findByText('Could not load the next runs.')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText('No upcoming runs in the next year.')).toBeInTheDocument();
        expect(screen.getByText(/Skipped holidays: 2026-12-25/)).toBeInTheDocument();
    });
});
