import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import PrincipalPicker from './PrincipalPicker';

const people = { count: 20 };

// The network is the seam: GET /api/automation/:id/principals answers `people.count` colleagues.
beforeEach(() => {
    stubRecordingFetch(({ url }) => (url.includes('/principals')
        ? jsonResponse({ users: Array.from({ length: people.count }, (_, i) => ({ id: `u${i}`, name: `Colleague ${i}` })), groups: [] })
        : jsonResponse({ error: 'unexpected' }, 404)));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('PrincipalPicker', () => {
    it('lists more than eight people without typing, and invites typing', async () => {
        people.count = 20;
        const user = userEvent.setup();
        render(withQueryClient(<PrincipalPicker automationId="a1" onPick={vi.fn()} />));
        await user.click(screen.getByRole('combobox', { name: 'Add a person or group' }));
        expect(await screen.findAllByRole('option')).toHaveLength(20);
        expect(screen.getByTestId('principal-type-hint')).toHaveTextContent('Type a name to find someone');
    });

    it('asks for more letters when the list is cut off, and pressing on the list keeps it open', async () => {
        people.count = 70;
        const user = userEvent.setup();
        render(withQueryClient(<PrincipalPicker automationId="a2" onPick={vi.fn()} />));
        await user.click(screen.getByRole('combobox', { name: 'Add a person or group' }));
        expect(await screen.findAllByRole('option')).toHaveLength(50);
        expect(screen.getByTestId('principal-type-hint')).toHaveTextContent('Type more of a name to see the others');
        await user.pointer({ keys: '[MouseLeft>]', target: screen.getByRole('listbox') });
        expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('can find a colleague beyond the first 500 people and select them by keyboard', async () => {
        const users = Array.from({ length: 500 }, (_, i) => ({ id: `u${i}`, name: `Member ${i}` }));
        const calls = stubRecordingFetch(({ url }) => url.endsWith('/principals')
            ? jsonResponse({ users, moreUsers: true, groups: [{ id: 'g', name: 'Sales' }] })
            : jsonResponse({ users: [{ id: 'u701', name: 'Jasmin' }], groups: [] }));
        const user = userEvent.setup();
        const onPick = vi.fn();
        render(withQueryClient(<PrincipalPicker automationId="a3" onPick={onPick} />));
        const input = screen.getByRole('combobox');
        await user.click(input);
        await screen.findByText('Sales');
        await user.type(input, 'Jasmin');
        await screen.findByText('Jasmin');
        await user.keyboard('{ArrowDown}{Enter}');
        expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'u701', name: 'Jasmin' }));
        expect(calls.map(c => c.url.split('/api/').at(-1))).toEqual([
            'automation/a3/principals', 'automation/a3/principals?q=Jasmin',
        ]);
        expect(input).toHaveFocus();
        expect(input).toHaveAttribute('aria-expanded', 'false');
    });

    it('stays within this automation’s directory on error and restores focus on retry', async () => {
        let first = true;
        const calls = stubRecordingFetch(() => {
            if (first) { first = false; return jsonResponse({}, 404); }
            return jsonResponse({ users: [{ id: 'u3', name: 'Jasmin' }], groups: [] });
        });
        const user = userEvent.setup();
        render(withQueryClient(<PrincipalPicker automationId="a4" onPick={vi.fn()} />));
        const input = screen.getByRole('combobox');
        await user.click(input);
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not load people and groups.');
        expect(input).toHaveAttribute('aria-expanded', 'false');
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText('Jasmin')).toBeInTheDocument();
        expect(input).toHaveFocus();
        expect(calls).toHaveLength(2);
        expect(calls.every(c => c.url.endsWith('/automation/a4/principals'))).toBe(true);
    });
});
