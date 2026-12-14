import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ResourcePlanner } from './ResourcePlanner';
import { calendarDays, plan } from './plannerModel';
import { dayInZone, dayNumber } from './shared';

const date = '2026-03-27';
const props = {
    startDate: date, locale: 'nl-NL',
    resources: [{ id: 'm', name: 'Max', capacity: 6 }, { id: 'j', name: 'Jo', capacity: 8 }],
    bookings: [{ id: '1', resourceId: 'm', date, title: 'Revisie', hours: 6.5 }],
};

describe('ResourcePlanner', () => {
    it('navigates months and opens the chosen day with the matching booking', async () => {
        expect(calendarDays('2028-02-20', 'month')).toHaveLength(29);
        const user = userEvent.setup();
        const onRangeChange = vi.fn();
        render(<ResourcePlanner {...props} days="month" onRangeChange={onRangeChange} />);
        await user.click(screen.getByRole('button', { name: 'Previous period' }));
        expect(onRangeChange).toHaveBeenLastCalledWith('2026-02-01', '2026-02-28');
        await user.click(screen.getByRole('button', { name: 'Next period' }));
        await user.click(screen.getByRole('button', { name: /Max · 2026-03-27 · 6,5/ }));
        expect(onRangeChange).toHaveBeenLastCalledWith(date, date);
        expect(screen.getByText('Revisie')).toBeVisible();
    });
    it('counts overloads per day, honours exceptions and handles a daylight saving boundary', () => {
        expect(dayInZone(new Date('2026-03-29T22:30:00Z'), 'Europe/Amsterdam')).toBe('2026-03-30');
        expect(dayNumber('2026-02-29')).toBeNull();
        const days = calendarDays(date, 7);
        expect(days[0]).toBe('2026-03-23');
        expect(days[6]).toBe('2026-03-29');
        const result = plan([{ ...props.resources[0], availability: { [days[0]]: 0, [days[6]]: 4 } }], props.bookings, days);
        expect(result.total).toEqual({ capacity: 28, used: 6.5, unknown: false });
        expect(result.conflicts).toBe(1);
    });
    it('retains unknown time and distinguishes missing references from other weeks', () => {
        const [item] = props.bookings;
        const result = plan([{ ...props.resources[0], capacity: null }], [
            { ...item, hours: null }, { ...item, date: '2026-03-30' }, { ...item, resourceId: 'gone' }, { ...item, date: '' },
        ], [date]);
        expect(result).toMatchObject({ skipped: 2, visible: 1, total: { capacity: null, unknown: true } });
    });
    it('supports moving without drag, keeps a refused edit and sends only identifiers and the date', async () => {
        const user = userEvent.setup();
        const move = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        render(<ResourcePlanner {...props} onMove={move} partial />);
        expect(screen.getByText('Only loaded rows are included')).toBeVisible();
        await user.click(screen.getByRole('button', { name: /Move · Revisie/ }));
        const editor = within(screen.getByRole('group'));
        expect(editor.getByRole('combobox')).toHaveFocus();
        const apply = editor.getByRole('button', { name: 'Move' });
        expect(apply).toBeDisabled();
        await user.selectOptions(editor.getByRole('combobox'), 'j');
        await user.click(apply);
        expect(move).toHaveBeenLastCalledWith({ id: '1', resourceId: 'j', date });
        expect(await screen.findByRole('alert')).toBeVisible();
        await user.click(apply);
        expect(screen.queryByRole('group')).toBeNull();
        expect(screen.getByText('Revisie')).toBeVisible();
    });
    it('filters people locally, identifies summary scope and delivers a chosen range and slot', async () => {
        const user = userEvent.setup();
        const range = vi.fn(), create = vi.fn();
        render(<ResourcePlanner {...props} onRangeChange={range} onCreate={create} />);
        expect(screen.queryByRole('button', { name: /Move/ })).toBeNull();
        await user.type(screen.getByRole('searchbox'), 'jo');
        expect(screen.queryByText('Max')).toBeNull();
        expect(screen.getByText('All resources')).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Next period' }));
        expect(range).toHaveBeenCalledWith('2026-03-30', '2026-04-03');
        await user.click(screen.getByRole('button', { name: 'New booking · Jo · 2026-03-30' }));
        expect(create).toHaveBeenCalledWith({ resourceId: 'j', date: '2026-03-30' });
    });
});
