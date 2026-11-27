/**
 * Upcoming without a connected calendar (redesign 5.6, increment 6): one
 * action to connect, or, when the member cannot, a sentence naming the
 * administrator. Never only an explanation of what would show up here.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import CalendarConnect from './CalendarConnect';

const info = (over: Partial<{ microsoft: boolean; google: boolean; orgImport: boolean; adminName: string | null }>) => ({
    microsoft: false, google: false, orgImport: false, adminName: null, ...over,
});

describe('Upcoming without a calendar', () => {
    it('offers one action: connect the calendar (Microsoft when that is what the installation has)', async () => {
        const user = userEvent.setup();
        const onConnect = vi.fn();
        render(<CalendarConnect info={info({ microsoft: true, adminName: 'Ilse Verbeek' })} onConnect={onConnect} />);
        expect(screen.getAllByRole('button')).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: 'Connect calendar' }));
        expect(onConnect).toHaveBeenCalledWith('microsoft');
    });

    it('offers both when the installation has Microsoft and Google: a Google calendar is not left out', async () => {
        const user = userEvent.setup();
        const onConnect = vi.fn();
        render(<CalendarConnect info={info({ microsoft: true, google: true })} onConnect={onConnect} />);
        expect(screen.getAllByRole('button')).toHaveLength(2);
        await user.click(screen.getByRole('button', { name: 'Connect Google calendar' }));
        expect(onConnect).toHaveBeenCalledWith('google');
        await user.click(screen.getByRole('button', { name: 'Connect Microsoft calendar' }));
        expect(onConnect).toHaveBeenCalledWith('microsoft');
    });

    it('connects Google when that is what the installation has', async () => {
        const user = userEvent.setup();
        const onConnect = vi.fn();
        render(<CalendarConnect info={info({ google: true })} onConnect={onConnect} />);
        await user.click(screen.getByRole('button', { name: 'Connect calendar' }));
        expect(onConnect).toHaveBeenCalledWith('google');
    });

    it('names the administrator when the member cannot connect one', () => {
        render(<CalendarConnect info={info({ adminName: 'Ilse Verbeek' })} onConnect={vi.fn()} />);
        expect(screen.getByTestId('upcoming-ask-admin').textContent).toContain('ask Ilse Verbeek (your administrator)');
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('says "your administrator" when there is no name to give', () => {
        render(<CalendarConnect info={info({})} onConnect={vi.fn()} />);
        expect(screen.getByTestId('upcoming-ask-admin').textContent).toContain('ask your administrator');
    });

    it('says the organisation imports the Teams meetings itself, with nothing to connect', () => {
        render(<CalendarConnect info={info({ orgImport: true, microsoft: true })} onConnect={vi.fn()} />);
        expect(screen.getByText(/Your organisation turns your Teams meetings into notes/)).toBeTruthy();
        expect(screen.queryByRole('button')).toBeNull();
    });
});
